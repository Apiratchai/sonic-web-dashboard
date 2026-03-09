import re

with open('api.py', 'r') as f:
    text = f.read()

def inject(m):
    return m.group(1) + "        target_ip = request.args.get('ip', SONIC_IP)\n" + m.group(2).replace("DB_CONFIG)", "DB_CONFIG, host=target_ip)").replace("DB_STATE)", "DB_STATE, host=target_ip)").replace("DB_APPL)", "DB_APPL, host=target_ip)").replace("DB_COUNTERS)", "DB_COUNTERS, host=target_ip)")

out = re.sub(r'(def [a-zA-Z0-9_]+\([^)]*\):\n(?: *"""[^"]*"""\n)? *try:\n)(.*?)(?=\n *except|\n\n@app|\Z)', inject, text, flags=re.DOTALL)

with open('api_patched.py', 'w') as f:
    f.write(out)
