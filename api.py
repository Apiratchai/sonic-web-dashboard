"""
SONiC Switch Dashboard API — v2
Full Redis coverage: APPL_DB, COUNTERS_DB, CONFIG_DB, STATE_DB
New: FDB/MAC table, ACL, QoS, MCLAG, Mirror, RIF counters,
     Queue counters, Features, NTP, per-port detail endpoint.

Redis DB mapping:
  DB 0  = APPL_DB
  DB 2  = COUNTERS_DB
  DB 4  = CONFIG_DB
  DB 6  = STATE_DB

Usage:
  /home/apiratchai/venv/venv_network/bin/python api.py
"""

import os
import time
from flask import Flask, request, jsonify, send_from_directory, request, request
from flask_cors import CORS
import redis

app = Flask(__name__)
CORS(app)

# ─── Config ───────────────────────────────────────────────────────────────────
SONIC_IP   = "172.17.0.2"
SONIC_PORT = 6379

import threading
from collections import deque

# Store the last 50 events
recent_logs = deque(maxlen=50)

def redis_listener():
    print(f"[*] Starting background Redis listener on {SONIC_IP} for live logs...")
    while True:
        try:
            r = redis.Redis(host=SONIC_IP, port=SONIC_PORT, decode_responses=True)
            p = r.pubsub()
            # Subscribe to APPL_DB (0), COUNTERS_DB (2), CONFIG_DB (4), STATE_DB (6)
            # We add a specific keyspace for CRM stats on DB2 to see some regular heartbeat activity
            p.psubscribe('__keyevent@0__:*', '__keyevent@4__:*', '__keyevent@6__:*', '__keyspace@2__:CRM:*')
            for message in p.listen():
                if message['type'] == 'pmessage':
                    channel = message['channel']
                    data = message['data']
                    t = time.strftime('%b %d %H:%M:%S')
                    
                    if 'keyspace@2' in channel:
                        # db2 keyspace event
                        event = data # e.g. "hset"
                        key_name = channel.split(':', 1)[1] if ':' in channel else channel
                        recent_logs.appendleft(f"{t} sonic-db event: [COUNTERS_DB] {event} on {key_name}")
                    else:
                        # keyevent event
                        db_idx = channel.split('__')[1].replace('keyevent@', '')
                        db_name = "APPL_DB" if db_idx == '0' else "CONFIG_DB" if db_idx == '4' else "STATE_DB" if db_idx == '6' else f"DB{db_idx}"
                        event = channel.split(':')[-1]
                        recent_logs.appendleft(f"{t} sonic-db event: [{db_name}] {event} on key {data}")
        except Exception as e:
            print(f"[*] Redis listener error: {e}")
            time.sleep(5)

# Start background listener thread
listener_thread = threading.Thread(target=redis_listener, daemon=True)
listener_thread.start()

DB_APPL     = 0
DB_COUNTERS = 2
DB_CONFIG   = 4
DB_STATE    = 6

SEP_PIPE  = "|"
SEP_COLON = ":"

# ─── Helpers ──────────────────────────────────────────────────────────────────

def get_redis(db: int, host: str = SONIC_IP):
    return redis.StrictRedis(
        host=host, port=SONIC_PORT, db=db,
        decode_responses=True,
        socket_connect_timeout=2, socket_timeout=2
    )

def safe_hgetall(r, key):
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        return r.hgetall(key) or {}
    except Exception:
        return {}

def keys_matching(r, pattern):
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        return r.keys(pattern) or []
    except Exception:
        return []

def strip_prefix(key, sep):
    if sep in key:
        return key.split(sep, 1)[1]
    return key

# ─── /api/health ──────────────────────────────────────────────────────────────

@app.route("/api/health")
def health():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_CONFIG, host=target_ip)
        ok = r.ping()
        return jsonify({"status": "ok", "connected": ok, "host": SONIC_IP, "port": SONIC_PORT})
    except Exception as e:
        return jsonify({"status": "error", "connected": False, "error": str(e)}), 503

# ─── /api/system ──────────────────────────────────────────────────────────────

@app.route("/api/system")
def system_info():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_CONFIG, host=target_ip)
        meta = safe_hgetall(r, "DEVICE_METADATA|localhost")
        return jsonify(meta)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/ports ───────────────────────────────────────────────────────────────

@app.route("/api/ports")
def ports():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r_cfg   = get_redis(DB_CONFIG, host=target_ip)
        r_state = get_redis(DB_STATE, host=target_ip)
        r_appl  = get_redis(DB_APPL, host=target_ip)
        r_cnt   = get_redis(DB_COUNTERS, host=target_ip)

        cfg_keys      = sorted(keys_matching(r_cfg, "PORT|*"))
        port_name_map = safe_hgetall(r_cnt, "COUNTERS_PORT_NAME_MAP")

        result = []
        for key in cfg_keys:
            port_name = strip_prefix(key, SEP_PIPE)
            cfg   = safe_hgetall(r_cfg,   key)
            state = safe_hgetall(r_state, f"PORT_TABLE|{port_name}")
            appl  = safe_hgetall(r_appl,  f"PORT_TABLE:{port_name}")

            port_data = {**cfg, **appl, **state}
            port_data["name"] = port_name
            port_data["oper_status"] = (
                state.get("oper_status")
                or appl.get("oper_status")
                or cfg.get("oper_status", "unknown")
            )

            oid = port_name_map.get(port_name)
            if oid:
                raw = safe_hgetall(r_cnt, f"COUNTERS:{oid}")
                port_data["counters"] = _extract_port_counters(raw)
            else:
                port_data["counters"] = {}

            result.append(port_data)

        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/ports/<name> ────────────────────────────────────────────────────────

@app.route("/api/ports/<port_name>")
def port_detail(port_name):
    """
    Full detail for a single port — every field from every DB.
    Used by the frontend detail drawer.
    """
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r_cfg   = get_redis(DB_CONFIG, host=target_ip)
        r_state = get_redis(DB_STATE, host=target_ip)
        r_appl  = get_redis(DB_APPL, host=target_ip)
        r_cnt   = get_redis(DB_COUNTERS, host=target_ip)

        cfg   = safe_hgetall(r_cfg,   f"PORT|{port_name}")
        state = safe_hgetall(r_state, f"PORT_TABLE|{port_name}")
        appl  = safe_hgetall(r_appl,  f"PORT_TABLE:{port_name}")

        detail = {**cfg, **appl, **state, "name": port_name}
        detail["oper_status"] = (
            state.get("oper_status")
            or appl.get("oper_status")
            or cfg.get("oper_status", "unknown")
        )

        # Counters
        port_name_map = safe_hgetall(r_cnt, "COUNTERS_PORT_NAME_MAP")
        oid = port_name_map.get(port_name)
        if oid:
            raw = safe_hgetall(r_cnt, f"COUNTERS:{oid}")
            detail["counters"] = _extract_port_counters(raw)
            detail["counters_raw"] = raw  # full raw for detail view
        else:
            detail["counters"] = {}
            detail["counters_raw"] = {}

        # Queue info for this port
        q_name_map = safe_hgetall(r_cnt, "COUNTERS_QUEUE_NAME_MAP")
        queues = []
        prefix = f"{port_name}:"
        for q_key, q_oid in q_name_map.items():
            if q_key.startswith(prefix):
                q_idx = q_key.split(":", 1)[1]
                q_raw = safe_hgetall(r_cnt, f"COUNTERS:{q_oid}")
                queues.append({
                    "queue": q_idx,
                    "tx_packets":      q_raw.get("SAI_QUEUE_STAT_PACKETS",              "0"),
                    "tx_bytes":        q_raw.get("SAI_QUEUE_STAT_BYTES",                "0"),
                    "dropped_packets": q_raw.get("SAI_QUEUE_STAT_DROPPED_PACKETS",      "0"),
                    "dropped_bytes":   q_raw.get("SAI_QUEUE_STAT_DROPPED_BYTES",        "0"),
                    "wred_dropped":    q_raw.get("SAI_QUEUE_STAT_WRED_DROPPED_PACKETS", "0"),
                })
        detail["queues"] = sorted(queues, key=lambda x: int(x["queue"]) if x["queue"].isdigit() else 0)

        # LLDP neighbors on this port
        lldp = safe_hgetall(r_state, f"LLDP_ENTRY_TABLE:{port_name}")
        detail["lldp_neighbor"] = lldp if lldp else None

        # Transceiver info
        sfp = safe_hgetall(r_state, f"TRANSCEIVER_INFO|{port_name}")
        detail["transceiver"] = sfp if sfp else None

        # QoS mapping
        qos = safe_hgetall(r_cfg, f"PORT_QOS_MAP|{port_name}")
        detail["qos_map"] = qos if qos else None

        return jsonify(detail)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

def _extract_port_counters(raw):
    return {
        "rx_bytes":          raw.get("SAI_PORT_STAT_IF_IN_OCTETS",          "0"),
        "tx_bytes":          raw.get("SAI_PORT_STAT_IF_OUT_OCTETS",         "0"),
        "rx_packets":        raw.get("SAI_PORT_STAT_IF_IN_UCAST_PKTS",      "0"),
        "tx_packets":        raw.get("SAI_PORT_STAT_IF_OUT_UCAST_PKTS",     "0"),
        "rx_multicast":      raw.get("SAI_PORT_STAT_IF_IN_MULTICAST_PKTS",  "0"),
        "tx_multicast":      raw.get("SAI_PORT_STAT_IF_OUT_MULTICAST_PKTS", "0"),
        "rx_broadcast":      raw.get("SAI_PORT_STAT_IF_IN_BROADCAST_PKTS",  "0"),
        "tx_broadcast":      raw.get("SAI_PORT_STAT_IF_OUT_BROADCAST_PKTS", "0"),
        "rx_errors":         raw.get("SAI_PORT_STAT_IF_IN_ERRORS",          "0"),
        "tx_errors":         raw.get("SAI_PORT_STAT_IF_OUT_ERRORS",         "0"),
        "rx_drops":          raw.get("SAI_PORT_STAT_IF_IN_DISCARDS",        "0"),
        "tx_drops":          raw.get("SAI_PORT_STAT_IF_OUT_DISCARDS",       "0"),
        "rx_non_ucast":      raw.get("SAI_PORT_STAT_IF_IN_NON_UCAST_PKTS",  "0"),
        "tx_non_ucast":      raw.get("SAI_PORT_STAT_IF_OUT_NON_UCAST_PKTS", "0"),
        "rx_unknown_protos": raw.get("SAI_PORT_STAT_IF_IN_UNKNOWN_PROTOS",  "0"),
        "rx_pause":          raw.get("SAI_PORT_STAT_PAUSE_RX_PKTS",         "0"),
        "tx_pause":          raw.get("SAI_PORT_STAT_PAUSE_TX_PKTS",         "0"),
        "in_curr_occ_bytes": raw.get("SAI_PORT_STAT_IF_IN_CURR_OCCUPANCY_BYTES", "0"),
    }

# ─── /api/interfaces ──────────────────────────────────────────────────────────

@app.route("/api/interfaces")
def interfaces():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_CONFIG, host=target_ip)
        result = []
        patterns = [
            ("INTERFACE|*",             "ethernet"),
            ("VLAN_INTERFACE|*",        "vlan"),
            ("LOOPBACK_INTERFACE|*",    "loopback"),
            ("MGMT_INTERFACE|*",        "mgmt"),
            ("PORTCHANNEL_INTERFACE|*", "portchannel"),
        ]
        for pattern, itype in patterns:
            for key in sorted(keys_matching(r, pattern)):
                parts = key.split(SEP_PIPE)
                if len(parts) >= 3:
                    result.append({"type": itype, "interface": parts[1], "prefix": parts[2], "fields": safe_hgetall(r, key)})
                elif len(parts) == 2 and parts[1]:
                    result.append({"type": itype, "interface": parts[1], "prefix": "", "fields": safe_hgetall(r, key)})
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/vlans ───────────────────────────────────────────────────────────────

@app.route("/api/vlans")
def vlans():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_CONFIG, host=target_ip)
        vlan_keys   = sorted(keys_matching(r, "VLAN|*"))
        member_keys = sorted(keys_matching(r, "VLAN_MEMBER|*"))

        result = []
        for key in vlan_keys:
            vlan_name = strip_prefix(key, SEP_PIPE)
            info = safe_hgetall(r, key)
            info["name"] = vlan_name
            members = []
            for mk in member_keys:
                parts = mk.split(SEP_PIPE)
                if len(parts) == 3 and parts[1] == vlan_name:
                    m = safe_hgetall(r, mk)
                    m["port"] = parts[2]
                    members.append(m)
            info["members"] = members
            result.append(info)
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/portchannels ────────────────────────────────────────────────────────

@app.route("/api/portchannels")
def portchannels():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_CONFIG, host=target_ip)
        pc_keys     = sorted(keys_matching(r, "PORTCHANNEL|*"))
        member_keys = sorted(keys_matching(r, "PORTCHANNEL_MEMBER|*"))

        result = []
        for key in pc_keys:
            pc_name = strip_prefix(key, SEP_PIPE)
            info = safe_hgetall(r, key)
            info["name"] = pc_name
            members = []
            for mk in member_keys:
                parts = mk.split(SEP_PIPE)
                if len(parts) == 3 and parts[1] == pc_name:
                    m = safe_hgetall(r, mk)
                    m["port"] = parts[2]
                    members.append(m)
            info["members"] = members
            result.append(info)
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/bgp ─────────────────────────────────────────────────────────────────

@app.route("/api/bgp")
def bgp():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_CONFIG, host=target_ip)
        result = []
        for key in sorted(keys_matching(r, "BGP_NEIGHBOR|*")):
            info = safe_hgetall(r, key)
            info["neighbor_ip"] = strip_prefix(key, SEP_PIPE)
            result.append(info)
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/routes ──────────────────────────────────────────────────────────────

@app.route("/api/routes")
def routes():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_APPL, host=target_ip)
        result = []
        for key in sorted(keys_matching(r, "ROUTE_TABLE:*")):
            info = safe_hgetall(r, key)
            info["prefix"] = strip_prefix(key, SEP_COLON)
            result.append(info)
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/neighbors ───────────────────────────────────────────────────────────

@app.route("/api/neighbors")
def neighbors():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_APPL, host=target_ip)
        result = []
        for key in sorted(keys_matching(r, "NEIGH_TABLE:*")):
            rest  = strip_prefix(key, SEP_COLON)
            parts = rest.split(SEP_COLON, 1)
            info  = safe_hgetall(r, key)
            info["interface"] = parts[0] if len(parts) > 0 else rest
            info["ip"]        = parts[1] if len(parts) > 1 else ""
            result.append(info)
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/lldp ────────────────────────────────────────────────────────────────

@app.route("/api/lldp")
def lldp():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_STATE, host=target_ip)
        result = []
        for key in sorted(keys_matching(r, "LLDP_ENTRY_TABLE:*")):
            info = safe_hgetall(r, key)
            info["local_port"] = strip_prefix(key, SEP_COLON)
            result.append(info)
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/transceivers ────────────────────────────────────────────────────────

@app.route("/api/transceivers")
def transceivers():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_STATE, host=target_ip)
        result = []
        for key in sorted(keys_matching(r, "TRANSCEIVER_INFO|*")):
            info = safe_hgetall(r, key)
            info["port"] = strip_prefix(key, SEP_PIPE)
            result.append(info)
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/fdb ─────────────────────────────────────────────────────────────────

@app.route("/api/fdb")
def fdb():
    """
    FDB / MAC address table.
    APPL_DB FDB_TABLE:<vlan>:<mac>  fields: port, type
    """
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_APPL, host=target_ip)
        result = []
        for key in sorted(keys_matching(r, "FDB_TABLE:*")):
            rest = strip_prefix(key, SEP_COLON)   # Vlan1000:aa:bb:cc:dd:ee:ff
            parts = rest.split(":", 1)
            info = safe_hgetall(r, key)
            info["vlan"] = parts[0] if parts else ""
            info["mac"]  = parts[1] if len(parts) > 1 else ""
            result.append(info)
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/acl ─────────────────────────────────────────────────────────────────

@app.route("/api/acl")
def acl():
    """
    ACL tables and rules from CONFIG_DB.
    """
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_CONFIG, host=target_ip)
        tables = []
        for key in sorted(keys_matching(r, "ACL_TABLE|*")):
            info = safe_hgetall(r, key)
            info["name"] = strip_prefix(key, SEP_PIPE)
            # Collect rules for this table
            rules = []
            for rkey in sorted(keys_matching(r, f"ACL_RULE|{info['name']}|*")):
                rule = safe_hgetall(r, rkey)
                parts = rkey.split(SEP_PIPE)
                rule["rule_name"] = parts[2] if len(parts) > 2 else rkey
                rules.append(rule)
            info["rules"] = rules
            tables.append(info)
        return jsonify(tables)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/queues ──────────────────────────────────────────────────────────────

@app.route("/api/queues")
def queues():
    """
    Per-port per-queue counters from COUNTERS_DB.
    Structured as { port_name: [ {queue, tx_packets, ...}, ... ] }
    """
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r_cnt = get_redis(DB_COUNTERS, host=target_ip)
        q_name_map = safe_hgetall(r_cnt, "COUNTERS_QUEUE_NAME_MAP")

        grouped = {}
        for q_key, q_oid in q_name_map.items():
            # q_key = "EthernetX:0", "EthernetX:1" …
            if ":" in q_key:
                port, q_idx = q_key.rsplit(":", 1)
            else:
                port, q_idx = q_key, "?"
            raw = safe_hgetall(r_cnt, f"COUNTERS:{q_oid}")
            entry = {
                "queue":           q_idx,
                "tx_packets":      raw.get("SAI_QUEUE_STAT_PACKETS",              "0"),
                "tx_bytes":        raw.get("SAI_QUEUE_STAT_BYTES",                "0"),
                "dropped_packets": raw.get("SAI_QUEUE_STAT_DROPPED_PACKETS",      "0"),
                "dropped_bytes":   raw.get("SAI_QUEUE_STAT_DROPPED_BYTES",        "0"),
                "wred_dropped":    raw.get("SAI_QUEUE_STAT_WRED_DROPPED_PACKETS", "0"),
            }
            grouped.setdefault(port, []).append(entry)

        # Sort queues within each port numerically
        for port in grouped:
            grouped[port].sort(key=lambda x: int(x["queue"]) if x["queue"].isdigit() else 0)

        return jsonify(grouped)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/rif ─────────────────────────────────────────────────────────────────

@app.route("/api/rif")
def rif():
    """
    Router Interface (RIF) counters — per L3 interface in/out packets/bytes/errors.
    """
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r_cnt   = get_redis(DB_COUNTERS, host=target_ip)
        r_state = get_redis(DB_STATE, host=target_ip)

        rif_map = safe_hgetall(r_cnt, "COUNTERS_RIF_NAME_MAP")
        result  = []
        for rif_name, rif_oid in rif_map.items():
            raw = safe_hgetall(r_cnt, f"COUNTERS:{rif_oid}")
            result.append({
                "interface":   rif_name,
                "rx_packets":  raw.get("SAI_ROUTER_INTERFACE_STAT_IN_PACKETS",      "0"),
                "tx_packets":  raw.get("SAI_ROUTER_INTERFACE_STAT_OUT_PACKETS",     "0"),
                "rx_bytes":    raw.get("SAI_ROUTER_INTERFACE_STAT_IN_OCTETS",       "0"),
                "tx_bytes":    raw.get("SAI_ROUTER_INTERFACE_STAT_OUT_OCTETS",      "0"),
                "rx_errors":   raw.get("SAI_ROUTER_INTERFACE_STAT_IN_ERROR_OCTETS", "0"),
                "tx_errors":   raw.get("SAI_ROUTER_INTERFACE_STAT_OUT_ERROR_OCTETS","0"),
            })
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/features ────────────────────────────────────────────────────────────

@app.route("/api/features")
def features():
    """
    SONiC feature enable/disable status from CONFIG_DB FEATURE|*.
    """
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_CONFIG, host=target_ip)
        result = []
        for key in sorted(keys_matching(r, "FEATURE|*")):
            info = safe_hgetall(r, key)
            info["name"] = strip_prefix(key, SEP_PIPE)
            result.append(info)
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/ntp ─────────────────────────────────────────────────────────────────

@app.route("/api/ntp")
def ntp():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_CONFIG, host=target_ip)
        servers = []
        for key in sorted(keys_matching(r, "NTP_SERVER|*")):
            info = safe_hgetall(r, key)
            info["server"] = strip_prefix(key, SEP_PIPE)
            servers.append(info)
        cfg = safe_hgetall(r, "NTP|global")
        return jsonify({"servers": servers, "global": cfg})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/qos ─────────────────────────────────────────────────────────────────

@app.route("/api/qos")
def qos():
    """
    QoS config: Schedulers, WRED profiles, port QoS maps, TC/DSCP maps.
    """
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_CONFIG, host=target_ip)

        def fetch_table(pattern):
            result = {}
            for key in sorted(keys_matching(r, pattern)):
                name = strip_prefix(key, SEP_PIPE)
                result[name] = safe_hgetall(r, key)
            return result

        return jsonify({
            "scheduler":      fetch_table("SCHEDULER|*"),
            "wred_profile":   fetch_table("WRED_PROFILE|*"),
            "port_qos_map":   fetch_table("PORT_QOS_MAP|*"),
            "tc_to_queue":    fetch_table("TC_TO_QUEUE_MAP|*"),
            "dscp_to_tc":     fetch_table("DSCP_TO_TC_MAP|*"),
            "dot1p_to_tc":    fetch_table("DOT1P_TO_TC_MAP|*"),
            "pfc_priority_to_queue": fetch_table("MAP_PFC_PRIORITY_TO_QUEUE|*"),
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/mclag ───────────────────────────────────────────────────────────────

@app.route("/api/mclag")
def mclag():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_CONFIG, host=target_ip)
        domains = []
        for key in sorted(keys_matching(r, "MCLAG_DOMAIN|*")):
            info = safe_hgetall(r, key)
            info["domain_id"] = strip_prefix(key, SEP_PIPE)
            # Get MCLAG interfaces for this domain
            ifaces = []
            for ik in sorted(keys_matching(r, f"MCLAG_INTERFACE|{info['domain_id']}|*")):
                parts = ik.split(SEP_PIPE)
                iface = safe_hgetall(r, ik)
                iface["interface"] = parts[2] if len(parts) > 2 else ""
                ifaces.append(iface)
            info["interfaces"] = ifaces
            domains.append(info)
        return jsonify(domains)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/mirror ──────────────────────────────────────────────────────────────

@app.route("/api/mirror")
def mirror():
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        target_ip = request.args.get('ip', SONIC_IP)
        r = get_redis(DB_CONFIG, host=target_ip)
        result = []
        for key in sorted(keys_matching(r, "MIRROR_SESSION|*")):
            info = safe_hgetall(r, key)
            info["name"] = strip_prefix(key, SEP_PIPE)
            result.append(info)
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/crm ───────────────────────────────────────────────────────────────────

@app.route("/api/crm")
def crm():
    """
    Critical Resource Monitoring (Hardware Table Utilization)
    From DB2 (COUNTERS_DB) -> CRM:STATS
    """
    try:
        target_ip = request.args.get('ip', SONIC_IP)
        r_cnt = get_redis(DB_COUNTERS, host=target_ip)
        stats = safe_hgetall(r_cnt, "CRM:STATS")
        return jsonify(stats)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ─── /api/logs ────────────────────────────────────────────────────────────────

@app.route("/api/logs")
def logs():
    target_ip = request.args.get('ip', SONIC_IP)
    if target_ip == SONIC_IP:
        # We collected real events in the background for the default IP
        messages = list(recent_logs)
        if not messages:
            messages = ["Waiting for real-time Redis Keyspace events..."]
        return jsonify({
            "lines": messages,
            "note": "Agentless Mode: Displaying live Redis keyspace events (APPL_DB / STATE_DB)."
        })
    else:
        return jsonify({
            "lines": ["Live event streaming currently only active for default switch IP."],
            "note": f"Agentless Mode Connected to {target_ip}."
        })

# ─── Static ───────────────────────────────────────────────────────────────────

@app.route("/")
def index():
    return send_from_directory(".", "index.html")

@app.route("/<path:filename>")
def static_files(filename):
    return send_from_directory(".", filename)

# ─── Main ─────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    print(f"🚀  SONiC Dashboard API v2 starting...")
    print(f"    SONiC Redis : {SONIC_IP}:{SONIC_PORT}")
    print(f"    Dashboard   : http://localhost:5000")
    app.run(host="0.0.0.0", port=5000, debug=True)
