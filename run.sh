#!/bin/bash
PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
BRIEFINGS="$PROJECT_DIR/briefings"
LOGS="$PROJECT_DIR/logs"
DATE=$(date +%Y-%m-%d)

# Carregar .env automaticamente
export $(grep -v '^#' "$PROJECT_DIR/.env" | xargs) 2>/dev/null

echo ''
echo '================================================'
echo '   SEAZONE CREATIVE MACHINE'
echo '================================================'
echo ''

if [ -z "$OPENAI_API_KEY" ]; then
  echo 'OPENAI_API_KEY nao encontrada no .env. Encerrando.'
  exit 1
fi

echo 'Chave OpenAI carregada do .env'
echo ''

echo 'Briefings disponíveis:'
ls "$BRIEFINGS"/*.md 2>/dev/null | grep -v '_template' | while read f; do
  echo "   -> $(basename "$f" .md)"
done

echo ''
read -p 'Qual briefing processar? (ex: campanha-verao): ' BRIEFING_NAME

FILE="$BRIEFINGS/${BRIEFING_NAME}.md"

if [ ! -f "$FILE" ]; then
  echo ''
  echo 'Arquivo nao encontrado.'
  exit 1
fi

echo ''
echo 'Briefing encontrado!'
echo ''

mkdir -p "$LOGS"
echo "[$DATE] Iniciando: $BRIEFING_NAME" >> "$LOGS/${DATE}_log.md"

claude "
Voce e o agente da Seazone Creative Machine.
Leia CLAUDE.md, context/seazone_brand.md e skills/creative_skills.md.
Processe o briefing em: briefings/${BRIEFING_NAME}.md
A chave OpenAI esta em OPENAI_API_KEY.
Para gerar imagem: bash generate_image.sh '[prompt]' '[nome_arquivo]'
Siga as etapas do CLAUDE.md. Gere o roteiro primeiro e aguarde aprovacao.
"
