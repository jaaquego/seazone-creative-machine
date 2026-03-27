const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { createFalClient } = require('@fal-ai/client');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const OpenAI = require('openai');
const { comporCriativo } = require('./compositor');

const PORT = 8080;
const ROOT = __dirname;

// === LOAD .env ===
const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) {
  fs.readFileSync(envPath, 'utf-8').split('\n').forEach(line => {
    line = line.trim();
    if (line && !line.startsWith('#')) {
      const eq = line.indexOf('=');
      if (eq > 0) process.env[line.substring(0, eq).trim()] = line.substring(eq + 1).trim();
    }
  });
}

const GEMINI_KEY = process.env.GEMINI_API_KEY || '';
const OPENROUTER_KEY = process.env.OPENROUTER_API_KEY || '';
const OPENAI_KEY = process.env.OPENAI_API_KEY || '';
const FAL_KEY = process.env.FAL_KEY || '';

// Configure clients
const fal = createFalClient({ credentials: FAL_KEY });
const openai = OPENAI_KEY ? new OpenAI({ apiKey: OPENAI_KEY }) : null;

// === HELPERS ===

function lerArquivo(filepath) {
  try { return fs.readFileSync(path.join(ROOT, filepath), 'utf-8'); }
  catch { return ''; }
}

function salvarArquivo(filepath, conteudo) {
  const full = path.join(ROOT, filepath);
  const dir = path.dirname(full);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(full, conteudo, 'utf-8');
}

function globFiles(pattern, dir) {
  const base = path.join(ROOT, dir);
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base).filter(f => {
    if (pattern === '*.md') return f.endsWith('.md');
    if (pattern === '*.png') return f.endsWith('.png');
    return true;
  }).map(f => path.join(dir, f));
}

function buscarUrl(url) {
  return new Promise((resolve) => {
    const mod = url.startsWith('https') ? https : require('http');
    const req = mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 10000 }, (res) => {
      let html = '';
      res.on('data', d => html += d);
      res.on('end', () => {
        const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        resolve(text.substring(0, 5000));
      });
    });
    req.on('error', () => resolve(`Pagina dinamica (React/JS). URL: ${url}`));
    req.on('timeout', () => { req.destroy(); resolve(`URL: ${url}. Timeout.`); });
  });
}

// === AGENTE TEXTO — OpenRouter (Claude 3.5 Sonnet) ===

async function chamarAgenteTexto(systemPrompt, userPrompt, maxTokens = 2000) {
  if (!OPENROUTER_KEY || OPENROUTER_KEY.includes('cole-sua')) {
    throw new Error('OPENROUTER_API_KEY nao configurada no .env');
  }

  return new Promise((resolve, reject) => {
    const postData = JSON.stringify({
      model: 'anthropic/claude-3.5-sonnet',
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    });
    const options = {
      hostname: 'openrouter.ai', path: '/api/v1/chat/completions', method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENROUTER_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'http://localhost:8080',
        'X-Title': 'Seazone Creative Machine',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 60000
    };
    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', d => body += d);
      res.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (data.error) return reject(new Error(data.error.message || 'Erro OpenRouter'));
          console.log('    [Texto] OpenRouter (Claude 3.5 Sonnet) OK');
          resolve(data.choices[0].message.content);
        } catch (e) { reject(new Error(`Parse error: ${body.substring(0, 200)}`)); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('OpenRouter timeout')); });
    req.write(postData);
    req.end();
  });
}

// === BUSCA FOTOS DO USUARIO ===

function buscarFotosCampanha(nome) {
  const dir = path.join(ROOT, 'assets', 'campanhas', nome);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => /\.(jpg|jpeg|png|webp)$/i.test(f))
    .sort()
    .map(f => path.join(dir, f));
}

// === ROTEIRO PARSER ===

function extrairVersao(texto, marcador) {
  const regex = new RegExp(marcador + '[\\s\\S]*?(?=## Vers|$)', 'i');
  const match = texto.match(regex);
  const bloco = match ? match[0] : texto;

  function campo(nome) {
    const r = new RegExp(nome + '[:\\s]+(.+?)(?:\\n|$)', 'i');
    const m = bloco.match(r);
    return m ? m[1].trim().replace(/\*+/g, '').replace(/["\u201C\u201D]/g, '') : '';
  }

  return {
    abordagem: campo('Abordagem'),
    headline: campo('Headline'),
    subheadline: campo('Subheadline'),
    cta: campo('CTA'),
    visual: campo('Descri..o visual') || campo('Descricao visual') || campo('Visual'),
    localizacao: campo('Localizacao') || campo('Localização') || '',
    roi: campo('ROI') || ''
  };
}

// === HTTP HELPERS ===

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'application/javascript',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg',
};

function sendJSON(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath);
  const mime = MIME[ext] || 'application/octet-stream';
  try {
    const content = fs.readFileSync(filePath);
    res.writeHead(200, { 'Content-Type': mime });
    res.end(content);
  } catch { res.writeHead(404); res.end('Not found'); }
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => resolve(body));
  });
}

function readBodyBuffer(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

// Parse multipart form data from buffer — extracts text fields and files
function parseMultipart(buffer, boundary) {
  const fields = {};
  const files = [];
  const sep = Buffer.from('--' + boundary);

  let start = 0;
  while (true) {
    const idx = buffer.indexOf(sep, start);
    if (idx === -1) break;
    const nextIdx = buffer.indexOf(sep, idx + sep.length);
    if (nextIdx === -1) break;

    const part = buffer.slice(idx + sep.length, nextIdx);
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd === -1) { start = nextIdx; continue; }

    const headerStr = part.slice(0, headerEnd).toString('utf-8');
    const body = part.slice(headerEnd + 4, part.length - 2); // trim trailing \r\n

    const nameMatch = headerStr.match(/name="([^"]+)"/);
    const filenameMatch = headerStr.match(/filename="([^"]+)"/);

    if (nameMatch) {
      const name = nameMatch[1];
      if (filenameMatch && filenameMatch[1]) {
        files.push({ field: name, filename: filenameMatch[1], data: body });
      } else {
        fields[name] = body.toString('utf-8').trim();
      }
    }
    start = nextIdx;
  }
  return { fields, files };
}

// === LOAD BRAND + SKILLS ===

function loadContext() {
  const brand = lerArquivo('context/brand-context.md');
  const skillFiles = [
    'skills/skill-01-aida-plus.md', 'skills/skill-02-headline-magnetica.md',
    'skills/skill-03-estrutura-video.md', 'skills/skill-04-formato-ideal.md',
    'skills/skill-05-direcao-arte.md', 'skills/skill-06-analise-competitiva.md',
    'skills/skill-07-checklist-qualidade.md'
  ];
  const skills = skillFiles.map(f => lerArquivo(f)).filter(Boolean).join('\n\n');
  return { brand, skills };
}

// === SERVER ===

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = url.pathname;

  try {

    // --- GET /api/campanhas ---
    if (pathname === '/api/campanhas') {
      const briefings = globFiles('*.md', 'briefings');
      const campanhas = [];
      for (const b of briefings) {
        const basename = path.basename(b, '.md');
        if (basename.toLowerCase().includes('template')) continue;
        const fullPath = path.join(ROOT, b);
        const imagens = globFiles('*.png', 'criativos/png').filter(i => path.basename(i).startsWith(basename));
        const roteiro = fs.existsSync(path.join(ROOT, 'roteiros', `${basename}_roteiro.md`));
        const status = imagens.length > 0 ? 'gerado' : (roteiro ? 'roteiro' : 'pendente');
        const stat = fs.statSync(fullPath);
        campanhas.push({
          nome: basename, status, imagens: imagens.length,
          data: new Date(stat.mtimeMs).toLocaleDateString('pt-BR')
        });
      }
      return sendJSON(res, campanhas);
    }

    // --- GET /api/roteiro ---
    if (pathname === '/api/roteiro') {
      const campanha = url.searchParams.get('campanha') || '';
      const conteudo = lerArquivo(`roteiros/${campanha}_roteiro.md`);
      if (!conteudo) return sendJSON(res, { erro: 'Roteiro nao encontrado' }, 404);
      return sendJSON(res, {
        campanha,
        versaoA: extrairVersao(conteudo, '## Vers.o A'),
        versaoB: extrairVersao(conteudo, '## Vers.o B'),
        raw: conteudo
      });
    }

    // --- GET /api/imagens ---
    if (pathname === '/api/imagens') {
      const imgs = globFiles('*.png', 'criativos/png');
      return sendJSON(res, imgs.map(i => path.basename(i)));
    }

    // --- DELETE /api/campanha ---
    if (pathname === '/api/campanha' && req.method === 'DELETE') {
      const nome = url.searchParams.get('nome') || '';
      if (!nome) return sendJSON(res, { erro: 'Nome nao informado' }, 400);
      const briefing = path.join(ROOT, 'briefings', `${nome}.md`);
      const roteiro = path.join(ROOT, 'roteiros', `${nome}_roteiro.md`);
      if (fs.existsSync(briefing)) fs.unlinkSync(briefing);
      if (fs.existsSync(roteiro)) fs.unlinkSync(roteiro);
      const imgDir = path.join(ROOT, 'criativos', 'png');
      if (fs.existsSync(imgDir)) {
        fs.readdirSync(imgDir).filter(f => f.startsWith(nome)).forEach(f => fs.unlinkSync(path.join(imgDir, f)));
      }
      return sendJSON(res, { ok: true });
    }

    // --- POST /api/analisar — Gemini/OpenRouter gera roteiro + salva fotos do usuario ---
    if (pathname === '/api/analisar' && req.method === 'POST') {
      const contentType = req.headers['content-type'] || '';

      let inputUrl = '', objetivo = '', canal = '', extra = '', tons = '';
      let uploadedFiles = [];

      if (contentType.includes('application/json')) {
        const rawBody = await readBody(req);
        const json = JSON.parse(rawBody);
        inputUrl = (json.url || '').trim();
        objetivo = json.objetivo || '';
        canal = json.canal || '';
        extra = json.extra || '';
        tons = json.tons || '';
      } else if (contentType.includes('multipart')) {
        const rawBuffer = await readBodyBuffer(req);
        const boundary = contentType.split('boundary=')[1];
        if (boundary) {
          const { fields, files } = parseMultipart(rawBuffer, boundary);
          inputUrl = (fields.url || '').trim();
          objetivo = fields.objetivo || '';
          canal = fields.canal || '';
          extra = fields.extra || '';
          tons = fields.tons || '';
          uploadedFiles = files;
        }
      }

      if (!inputUrl) return sendJSON(res, { erro: 'URL nao informada' }, 400);

      // Campaign name from URL
      let nome = inputUrl.replace(/https?:\/\/(www\.)?/, '').replace(/[^a-z0-9]/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase();
      if (nome.length > 40) nome = nome.substring(0, 40);

      // Save uploaded photos
      if (uploadedFiles.length > 0) {
        const campaignDir = path.join(ROOT, 'assets', 'campanhas', nome);
        if (!fs.existsSync(campaignDir)) fs.mkdirSync(campaignDir, { recursive: true });
        let fileCount = 0;
        for (const file of uploadedFiles) {
          if (file.data.length > 100) { // skip empty parts
            const ext = file.filename.split('.').pop().toLowerCase() || 'png';
            const savePath = path.join(campaignDir, `${file.field}_${String(fileCount++).padStart(2, '0')}.${ext}`);
            fs.writeFileSync(savePath, file.data);
            console.log(`    [Upload] Salvo: ${savePath}`);
          }
        }
      }

      // Fetch URL content
      const conteudoUrl = await buscarUrl(inputUrl);
      const { brand, skills } = loadContext();

      // Build complement from form fields
      let complemento = '';
      if (objetivo) complemento += `Objetivo: ${objetivo}\n`;
      if (canal) complemento += `Canal: ${canal}\n`;
      if (extra) complemento += `Informacoes extras: ${extra}\n`;
      if (tons) complemento += `Tom desejado: ${tons}\n`;

      console.log(`  Gerando roteiro via OpenRouter para: ${nome}`);

      // OpenRouter generates creative script
      const roteiroMd = await chamarAgenteTexto(
        `Voce e um estrategista de marketing criativo especializado na Seazone, empresa brasileira de gestao de short stay.

CONTEXTO DA MARCA:
${brand}

SKILLS DE CRIACAO:
${skills}

Gere roteiros criativos para posts estaticos do Instagram. Seja direto, criativo e use TODOS os dados fornecidos.
REGRA ABSOLUTA: NUNCA peca mais informacoes. NUNCA faca perguntas. Use o conteudo fornecido e infira o que faltar. Gere o roteiro IMEDIATAMENTE no formato pedido.`,

        `URL do briefing: ${inputUrl}

Conteudo extraido da pagina:
${conteudoUrl}

Complemento fornecido pelo usuario:
${complemento || 'Nenhum complemento. Use apenas o contexto da URL.'}

IMPORTANTE: Use TODOS os dados acima. Nao pergunte nada. Gere o roteiro completo agora.

Formato OBRIGATORIO (nao adicione NADA fora deste formato):

## Versao A
Abordagem: [nome curto da abordagem estrategica]
Headline: [frase impactante em portugues, maximo 8 palavras]
Subheadline: [complemento em portugues, maximo 15 palavras]
CTA: [chamada para acao em portugues, maximo 4 palavras]
Localizacao: [cidade e estado identificados na pagina, ex: Florianopolis SC]
ROI: [percentual de retorno se mencionado, senao deixe: N/A]
Descricao visual: [cena fotografica detalhada em portugues: tipo de imovel, ambiente, iluminacao, mood, angulo da camera]

## Versao B
Abordagem: [abordagem completamente diferente da A]
Headline: [headline diferente, maximo 8 palavras]
Subheadline: [subheadline diferente, maximo 15 palavras]
CTA: [CTA diferente, maximo 4 palavras]
Localizacao: [mesma localizacao da versao A]
ROI: [mesmo ROI da versao A]
Descricao visual: [cena visual completamente diferente da versao A]`
      );

      // Save files
      salvarArquivo(`briefings/${nome}.md`, `# Briefing: ${nome}\n\n**Data**: ${new Date().toLocaleDateString('pt-BR')}\n**URL**: ${inputUrl}\n\n## Complemento\n${complemento}\n\n## Conteudo extraido\n${conteudoUrl.substring(0, 1000)}\n`);
      salvarArquivo(`roteiros/${nome}_roteiro.md`, roteiroMd);

      console.log(`  Roteiro salvo: roteiros/${nome}_roteiro.md`);
      return sendJSON(res, { ok: true, campanha: nome });
    }

    // --- POST /api/ajustar — OPENROUTER reescreve roteiro com feedback ---
    if (pathname === '/api/ajustar' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const nome = body.campanha || '';
      const feedback = (body.feedback || '').trim();

      if (!feedback) return sendJSON(res, { erro: 'Informe o que deve ser ajustado' }, 400);

      const roteiroAtual = lerArquivo(`roteiros/${nome}_roteiro.md`);
      const briefing = lerArquivo(`briefings/${nome}.md`);
      const { brand } = loadContext();

      if (!roteiroAtual) return sendJSON(res, { erro: 'Roteiro nao encontrado' }, 404);

      console.log(`  Ajustando roteiro de ${nome} com feedback: "${feedback.substring(0, 60)}..."`);

      const novoRoteiro = await chamarAgenteTexto(
        `Voce e um estrategista de marketing criativo da Seazone.
Sua tarefa e revisar e corrigir roteiros criativos com base no feedback do usuario.
Mantenha tudo que nao foi pedido para mudar. Aplique APENAS o que o feedback pede.
NUNCA peca mais informacoes. Gere o roteiro corrigido imediatamente.

CONTEXTO DA MARCA:
${brand}`,

        `ROTEIRO ATUAL:
${roteiroAtual}

FEEDBACK DO USUARIO:
${feedback}

BRIEFING ORIGINAL:
${briefing}

Reescreva o roteiro aplicando exatamente o feedback acima.
Mantenha o mesmo formato obrigatorio:

## Versao A
Abordagem: [valor]
Headline: [valor]
Subheadline: [valor]
CTA: [valor]
Localizacao: [valor]
ROI: [valor]
Descricao visual: [valor]

## Versao B
Abordagem: [valor]
Headline: [valor]
Subheadline: [valor]
CTA: [valor]
Localizacao: [valor]
ROI: [valor]
Descricao visual: [valor]`
      );

      salvarArquivo(`roteiros/${nome}_roteiro.md`, novoRoteiro);
      console.log(`  Roteiro ajustado: roteiros/${nome}_roteiro.md`);
      return sendJSON(res, { ok: true, campanha: nome });
    }

    // --- POST /api/aprovar — COMPOSITOR com fotos do usuario ---
    if (pathname === '/api/aprovar' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const nome = body.campanha || '';
      const roteiroMd = lerArquivo(`roteiros/${nome}_roteiro.md`);

      if (!roteiroMd) return sendJSON(res, { erro: 'Roteiro nao encontrado' }, 404);

      // Busca fotos enviadas pelo usuario
      const fotos = buscarFotosCampanha(nome);
      if (fotos.length === 0) {
        return sendJSON(res, { erro: 'Nenhuma foto encontrada. Envie fotos do empreendimento na tela de Nova Campanha antes de aprovar.' }, 400);
      }

      // Parse roteiro fields
      const versaoA = extrairVersao(roteiroMd, '## Vers.o A');
      const versaoB = extrairVersao(roteiroMd, '## Vers.o B');

      // Extract localizacao and ROI (from versaoA or global)
      const localizacao = versaoA.localizacao || versaoB.localizacao || 'Florianópolis, SC';
      const roi = versaoA.roi || versaoB.roi || '';

      console.log(`  Compondo criativos com ${fotos.length} foto(s) do usuario...`);

      const imagensGeradas = [];
      const versoes = [
        { key: 'a', data: versaoA, foto: fotos[0] },
        { key: 'b', data: versaoB, foto: fotos[1 % fotos.length] }
      ];

      for (const v of versoes) {
        const outputPath = `criativos/png/${nome}_versao_${v.key}.png`;
        try {
          await comporCriativo({
            fotoUrl: v.foto,  // caminho local — compositor aceita
            headline: v.data.headline || 'Invista com a Seazone',
            subheadline: v.data.subheadline || '',
            cta: v.data.cta || 'Saiba mais',
            localizacao,
            nomeEmpreendimento: nome,
            dadoRoi: roi || 'N/A',
            outputPath
          });
          imagensGeradas.push(`${nome}_versao_${v.key}.png`);
        } catch (e) {
          console.error(`  Erro compositor versao ${v.key}: ${e.message}`);
          return sendJSON(res, { erro: `Erro ao compor criativo versao ${v.key.toUpperCase()}: ${e.message}` }, 500);
        }
      }

      console.log(`  ${imagensGeradas.length} criativos compostos com sucesso!`);
      return sendJSON(res, { ok: true, imagens: imagensGeradas });
    }

    // --- POST /api/gerar-script-video — Gemini/OpenRouter gera roteiro de cenas ---
    if (pathname === '/api/gerar-script-video' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const nome = body.campanha || '';
      const duracao = body.duracao || 20;
      const tom = body.tom || 'sofisticado';
      const extra = body.extra || '';

      const roteiroMd = lerArquivo(`roteiros/${nome}_roteiro.md`);
      const { brand } = loadContext();
      if (!roteiroMd) return sendJSON(res, { erro: 'Roteiro nao encontrado' }, 404);

      const numCenas = duracao <= 15 ? 3 : (duracao <= 20 ? 4 : 5);
      const durCena = Math.round(duracao / numCenas);

      console.log(`  Gerando script de video (${numCenas} cenas, ${duracao}s, tom: ${tom})`);

      try {
        const resposta = await chamarAgenteTexto(
          `Voce e um diretor de video especializado em marketing imobiliario brasileiro.
Crie scripts para videos curtos de Reels/Stories no Instagram.
Tom: ${tom}. Voz em portugues brasileiro natural e envolvente.
MARCA: ${brand}`,
          `ROTEIRO DO CRIATIVO:\n${roteiroMd}\n\n${extra ? 'INFORMACOES EXTRAS: ' + extra + '\n' : ''}
Crie um script de video de ${duracao} segundos dividido em ${numCenas} cenas.
Retorne APENAS JSON valido sem markdown:
{
  "titulo": "titulo curto e impactante do video",
  "descricao": "descricao em uma frase do objetivo",
  "cenas": [${Array.from({ length: numCenas }, (_, i) => `
    {"duracao": ${durCena}, "narracao": "texto narrado cena ${i + 1} em PT-BR", "visual": "cinematic prompt in English for Flux AI, scene ${i + 1}, 4k, vertical 9:16"}`).join(',')}
  ]
}`
        );
        const match = resposta.match(/\{[\s\S]*\}/);
        const script = JSON.parse(match[0]);
        salvarArquivo(`roteiros/${nome}_video_script.json`, JSON.stringify(script, null, 2));
        return sendJSON(res, { ok: true, script });
      } catch (e) {
        return sendJSON(res, { erro: e.message }, 500);
      }
    }

    // --- POST /api/renderizar-video — ElevenLabs + Fal.ai + FFmpeg ---
    if (pathname === '/api/renderizar-video' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const nome = body.campanha || '';
      const cenas = body.cenas || [];
      if (!cenas.length) return sendJSON(res, { erro: 'Nenhuma cena fornecida' }, 400);

      console.log(`  Renderizando video: ${nome} (${cenas.length} cenas)`);

      try {
        const { gerarVideo } = require('./video_generator');
        // Pass cenas directly to video generator
        const roteiroMd = lerArquivo(`roteiros/${nome}_roteiro.md`);
        const fotos = buscarFotosCampanha(nome);
        const { outputPath, script } = await gerarVideo(
          nome, roteiroMd, fotos.length > 0 ? fotos : null,
          cenas.reduce((s, c) => s + (c.duracao || 5), 0), 'sofisticado', '',
          cenas // pass edited cenas
        );
        return sendJSON(res, { ok: true, video: path.basename(outputPath) });
      } catch (e) {
        console.error(`  Erro renderizar: ${e.message}`);
        return sendJSON(res, { erro: e.message }, 500);
      }
    }

    // --- POST /api/gerar-video — Gemini + ElevenLabs + FFmpeg (legacy) ---
    if (pathname === '/api/gerar-video' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const nome = body.campanha || '';
      const duracao = body.duracao || 20;
      const tom = body.tom || 'sofisticado';
      const extra = body.extra || '';
      const fonte = body.fonte || 'fotos';

      const roteiroMd = lerArquivo(`roteiros/${nome}_roteiro.md`);
      if (!roteiroMd) return sendJSON(res, { erro: 'Roteiro nao encontrado. Gere o roteiro primeiro.' }, 404);

      // Busca fotos se fonte = 'fotos'
      const fotos = fonte === 'fotos' ? buscarFotosCampanha(nome) : [];
      if (fonte === 'fotos' && fotos.length === 0) {
        return sendJSON(res, { erro: 'Nenhuma foto encontrada para esta campanha. Envie fotos na tela Nova Campanha.' }, 400);
      }

      console.log(`  Gerando video para: ${nome} (duracao=${duracao}s, tom=${tom}, fonte=${fonte}, ${fotos.length} fotos)`);
      try {
        const { gerarVideo } = require('./video_generator');
        const { outputPath, script } = await gerarVideo(nome, roteiroMd, fotos.length > 0 ? fotos : null, duracao, tom, extra);
        return sendJSON(res, { ok: true, video: path.basename(outputPath), script });
      } catch (e) {
        console.error(`  Erro video: ${e.message}`);
        return sendJSON(res, { erro: e.message }, 500);
      }
    }

    // --- GET /api/videos ---
    if (pathname === '/api/videos') {
      const videoDir = path.join(ROOT, 'criativos', 'videos');
      if (!fs.existsSync(videoDir)) return sendJSON(res, []);
      const videos = fs.readdirSync(videoDir).filter(f => f.endsWith('.mp4')).sort();
      return sendJSON(res, videos);
    }

    // === STATIC FILES ===
    if (pathname === '/' || pathname === '/index.html') return sendFile(res, path.join(ROOT, 'index.html'));
    if (pathname.startsWith('/assets/')) return sendFile(res, path.join(ROOT, pathname.substring(1)));
    if (pathname.startsWith('/criativos/png/')) return sendFile(res, path.join(ROOT, pathname.substring(1)));
    if (pathname.startsWith('/criativos/videos/')) return sendFile(res, path.join(ROOT, pathname.substring(1)));

    // Fallback
    const filePath = path.join(ROOT, pathname.substring(1));
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) return sendFile(res, filePath);

    res.writeHead(404);
    res.end('Not found');

  } catch (e) {
    console.error('Server error:', e.message);
    if (!res.headersSent) sendJSON(res, { erro: e.message }, 500);
  }
});

server.listen(PORT, () => {
  const ok = (key, placeholder) => key && !key.includes(placeholder || 'cole-sua');
  console.log(`\n  Seazone Creative Machine rodando em http://localhost:${PORT}`);
  console.log(`  ─────────────────────────────────────`);
  console.log(`  TEXTO (roteiros/ajustes):`);
  console.log(`    OpenRouter (Claude 3.5 Sonnet): ${ok(OPENROUTER_KEY) ? 'Configurado' : 'PENDENTE — edite .env'}`);
  console.log(`  IMAGENS (criativos):`);
  console.log(`    Fotos do usuario + Compositor HTML/Playwright`);
  console.log(`  ─────────────────────────────────────\n`);
});
