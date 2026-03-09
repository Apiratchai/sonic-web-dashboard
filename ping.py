import redis

SONIC_IP = '172.17.0.2'

try:
    # เชื่อมต่อหา SONiC
    r = redis.StrictRedis(host=SONIC_IP, port=6379, decode_responses=True)
    # ลอง Ping ดู
    if r.ping():
        print("✅ Connection Success! SONiC replied with PONG")
except Exception as e:
    print(f"❌ Connection Failed: {e}")
