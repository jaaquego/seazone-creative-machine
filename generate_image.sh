#!/bin/bash
PROMPT="$1"
FILENAME="$2"
OUTPUT_DIR="$(cd "$(dirname "$0")" && pwd)/criativos/png"
OUTPUT_PATH="$OUTPUT_DIR/${FILENAME}.png"

if [ -z "$PROMPT" ] || [ -z "$FILENAME" ]; then
  echo 'Uso: bash generate_image.sh prompt nome_arquivo'
  exit 1
fi

if [ -z "$OPENAI_API_KEY" ]; then
  echo 'OPENAI_API_KEY nao encontrada. Rode via run.sh'
  exit 1
fi

echo 'Gerando imagem...'

RESPONSE=$(curl -s https://api.openai.com/v1/images/generations \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $OPENAI_API_KEY" \
  -d "{
    \"model\": \"gpt-image-1\",
    \"prompt\": $(echo "$PROMPT" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))'),
    \"n\": 1,
    \"size\": \"1024x1024\",
    \"quality\": \"high\",
    \"output_format\": \"png\"
  }")

ERROR=$(echo "$RESPONSE" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d.get('error',{}).get('message',''))" 2>/dev/null)
if [ -n "$ERROR" ]; then
  echo "Erro da API: $ERROR"
  exit 1
fi

mkdir -p "$OUTPUT_DIR"
echo "$RESPONSE" | python3 -c "
import json, sys, base64
d = json.load(sys.stdin)
b64 = d['data'][0]['b64_json']
with open('$OUTPUT_PATH', 'wb') as f:
    f.write(base64.b64decode(b64))
print('Salvo em: $OUTPUT_PATH')
"
