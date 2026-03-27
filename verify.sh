#!/bin/bash
PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
PASS=0
FAIL=0

echo ''
echo '================================================'
echo '   SEAZONE CREATIVE MACHINE — VERIFICAÇÃO'
echo '================================================'
echo ''

check() {
  if [ -e "$PROJECT_DIR/$1" ]; then
    echo "  [OK]  $1"
    PASS=$((PASS + 1))
  else
    echo "  [FALHA]  $1"
    FAIL=$((FAIL + 1))
  fi
}

echo '--- Estrutura de pastas ---'
check "briefings"
check "context"
check "roteiros"
check "criativos/png"
check "criativos/mp4"
check "criativos/variacoes"
check "exports"
check "skills"
check "logs"

echo ''
echo '--- Arquivos de contexto ---'
check "context/brand-context.md"
check "context/agent-instructions.md"

echo ''
echo '--- Skills ---'
check "skills/skill-01-aida-plus.md"
check "skills/skill-02-headline-magnetica.md"
check "skills/skill-03-estrutura-video.md"
check "skills/skill-04-formato-ideal.md"
check "skills/skill-05-direcao-arte.md"
check "skills/skill-06-analise-competitiva.md"
check "skills/skill-07-checklist-qualidade.md"

echo ''
echo '--- Scripts ---'
check "run.sh"
check "generate_image.sh"
check "verify.sh"

echo ''
echo '--- Template de briefing ---'
check "briefings/TEMPLATE-briefing.md"

echo ''
echo '--- Validação de conteúdo ---'

if grep -q "OpenAI Image API" "$PROJECT_DIR/context/agent-instructions.md" 2>/dev/null; then
  echo "  [OK]  ETAPA 5 atualizada para OpenAI Image API"
  PASS=$((PASS + 1))
else
  echo "  [FALHA]  ETAPA 5 ainda referencia Canva MCP"
  FAIL=$((FAIL + 1))
fi

if grep -q "gpt-image-1" "$PROJECT_DIR/generate_image.sh" 2>/dev/null; then
  echo "  [OK]  generate_image.sh usa modelo gpt-image-1"
  PASS=$((PASS + 1))
else
  echo "  [FALHA]  generate_image.sh não referencia gpt-image-1"
  FAIL=$((FAIL + 1))
fi

if grep -q "OPENAI_API_KEY" "$PROJECT_DIR/run.sh" 2>/dev/null; then
  echo "  [OK]  run.sh solicita OPENAI_API_KEY"
  PASS=$((PASS + 1))
else
  echo "  [FALHA]  run.sh não solicita chave OpenAI"
  FAIL=$((FAIL + 1))
fi

echo ''
echo '================================================'
echo "   RESULTADO: $PASS OK  |  $FAIL FALHA(S)"
echo '================================================'
echo ''

if [ "$FAIL" -eq 0 ]; then
  echo '   Seazone Creative Machine pronta para uso!'
else
  echo '   Corrija os itens acima antes de prosseguir.'
fi
echo ''
