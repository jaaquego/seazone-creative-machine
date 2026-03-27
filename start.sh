#!/bin/bash
echo ''
echo '================================================'
echo '   SEAZONE CREATIVE MACHINE — Server'
echo '================================================'
echo ''
# Matar servidor anterior se existir
pkill -f "node server.js" 2>/dev/null
sleep 1
echo 'Iniciando servidor Node.js...'
node server.js &
sleep 2
start http://localhost:8080 2>/dev/null || open http://localhost:8080 2>/dev/null || xdg-open http://localhost:8080 2>/dev/null || echo 'Abra manualmente: http://localhost:8080'
echo 'Interface rodando em http://localhost:8080'
echo 'Pressione Ctrl+C para parar'
wait
