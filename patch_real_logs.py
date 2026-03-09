import re
import os

with open('api.py', 'r') as f:
    text = f.read()

# Remove the fake logs logic
logs_function_new = """@app.route("/api/logs")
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
        })"""

# Use regex to replace the old logs function
text = re.sub(r'@app\.route\("/api/logs"\)\ndef logs\(\):.*?return jsonify\(\{.*?"note": "Agentless Mode Active."\n        \}\)', logs_function_new, text, flags=re.DOTALL)


# Add the background thread logic at the top
thread_logic = """import threading
from collections import deque
import time

# Store the last 50 events
recent_logs = deque(maxlen=50)

def redis_listener():
    print(f"[*] Starting background Redis listener on {SONIC_IP} for live logs...")
    while True:
        try:
            r = redis.Redis(host=SONIC_IP, port=SONIC_PORT, decode_responses=True)
            p = r.pubsub()
            # Subscribe to APPL_DB (0), COUNTERS_DB (2), STATE_DB (6)
            p.psubscribe('__keyevent@0__:*', '__keyevent@6__:*')
            for message in p.listen():
                if message['type'] == 'pmessage':
                    channel = message['channel']
                    data = message['data']
                    t = time.strftime('%b %d %H:%M:%S')
                    # format e.g., __keyevent@0__:hset -> DB0 hset
                    db_idx = channel.split('__')[1].replace('keyevent@', '')
                    db_name = "APPL_DB" if db_idx == '0' else "STATE_DB" if db_idx == '6' else f"DB{db_idx}"
                    event = channel.split(':')[-1]
                    recent_logs.appendleft(f"{t} sonic-db event: [{db_name}] {event} on key {data}")
        except Exception as e:
            print(f"[*] Redis listener error: {e}")
            time.sleep(5)

# Start background listener thread
listener_thread = threading.Thread(target=redis_listener, daemon=True)
listener_thread.start()
"""

# Inject after imports
text = text.replace("import redis\n", "import redis\n" + thread_logic + "\n")

with open('api.py', 'w') as f:
    f.write(text)
