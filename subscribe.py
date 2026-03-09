import redis

r = redis.StrictRedis(host='172.17.0.2', port=6379, db=4, decode_responses=True)
p = r.pubsub()
p.psubscribe('*') # รอฟังการเปลี่ยนแปลงใน CONFIG_DB

print("Waiting for events in CONFIG_DB...")
for message in p.listen():
    print(message)
