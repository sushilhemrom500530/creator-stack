#!/usr/bin/env bash
# Starts a throwaway single-node replica set for the tests.
set -euo pipefail
docker run -d --name test-mongo --network host mongo:8 mongod --replSet rs0 --port 27117 --bind_ip 127.0.0.1
for _ in $(seq 60); do
  if docker exec test-mongo mongosh --quiet --port 27117 --eval \
    'try { rs.status() } catch { rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27117" }] }) } quit(db.hello().isWritablePrimary ? 0 : 1)'; then
    exit 0
  fi
  sleep 1
done
docker logs test-mongo | tail -50
exit 1
