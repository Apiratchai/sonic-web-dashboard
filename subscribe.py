import redis
import json
import time

target = "172.17.0.2"

r = redis.Redis(host=target, port=6379, db=0, decode_responses=True)
p = r.pubsub()

# Subscribe to everything on all DBs using keyspace/keyevent notifications (if enabled)
p.psubscribe('__key*__:*')

print(f"Listening for Redis events on {target}...")

for message in p.listen():
    if message['type'] == 'pmessage':
        print(f"[{time.strftime('%H:%M:%S')}] {message['channel']}: {message['data']}")
        
