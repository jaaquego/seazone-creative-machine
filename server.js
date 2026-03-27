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

// === GEMINI 2.5 Flash (principal) ===

async function chamarGemini(systemPrompt, userPrompt, maxTokens = 2000) {
  const genAI = new GoogleGenerativeAI(GEMINI_KEY);
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash-preview-05-20',
    systemInstruction: systemPrompt
  });
  const result = await model.generateContent({
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: { maxOutputTokens: maxTokens, temperature: 0.7 }
  });
  return result.response.text();
}

// === OPENROUTER (backup — Claude 3.5 Sonnet) ===

function chamarOpenRouter(systemPrompt, userPrompt, maxTokens = 2000) {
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

// === AGENTE TEXTO — Gemini primeiro, OpenRouter como fallback ===

async function chamarAgenteTexto(systemPrompt, userPrompt, maxTokens = 2000) {
  const hasGemini = GEMINI_KEY && !GEMINI_KEY.includes('cole-sua');
  const hasOR = OPENROUTER_KEY && !OPENROUTER_KEY.includes('cole-sua');

  if (hasGemini) {
    try {
      console.log('    [Texto] Usando Gemini 2.5 Flash');
      return await chamarGemini(systemPrompt, userPrompt, maxTokens);
    } catch (e) {
      console.log(`    [Texto] Gemini falhou (${e.message}), tentando OpenRouter...`);
    }
  }
  if (hasOR) {
    console.log('    [Texto] Usando OpenRouter (Claude 3.5 Sonnet)');
    return await chamarOpenRouter(systemPrompt, userPrompt, maxTokens);
  }
  throw new Error('Nenhuma API de texto disponivel. Configure GEMINI_API_KEY ou OPENROUTER_API_KEY no .env');
}

// === OPENAI IMAGE (gpt-image-1 / dall-e-3) ===

async function gerarImagemOpenAI(prompt, filename) {
  if (!openai) throw new Error('OPENAI_API_KEY nao configurada');

  const models = ['gpt-image-1', 'dall-e-3'];
  for (const model of models) {
    try {
      const params = {
        model,
        prompt,
        n: 1,
        size: '1024x1024',
        response_format: 'b64_json'
      };
      if (model === 'dall-e-3') params.quality = 'hd';
      else params.quality = 'high';

      const resp = await openai.images.generate(params);
      const b64 = resp.data[0].b64_json;
      const imgDir = path.join(ROOT, 'criativos', 'png');
      if (!fs.existsSync(imgDir)) fs.mkdirSync(imgDir, { recursive: true });
      const filepath = path.join(imgDir, `${filename}.png`);
      fs.writeFileSync(filepath, Buffer.from(b64, 'base64'));
      console.log(`    [Imagem] Gerada com ${model}: ${filename}.png`);
      return filepath;
    } catch (e) {
      console.log(`    [Imagem] ${model} falhou: ${e.message}`);
    }
  }
  throw new Error('Nenhum modelo OpenAI de imagem funcionou');
}

// === FAL.AI (Flux — fallback de imagem) ===

async function gerarImagemFal(prompt, filename) {
  const resultado = await fal.subscribe('fal-ai/flux/dev', {
    input: {
      prompt, image_size: 'landscape_16_9',
      num_inference_steps: 28, guidance_scale: 3.5,
      num_images: 1, enable_safety_checker: true
    }
  });
  const imgUrl = resultado.data.images[0].url;
  return new Promise((resolve, reject) => {
    const mod = imgUrl.startsWith('https') ? https : require('http');
    mod.get(imgUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      const chunks = [];
      res.on('data', d => chunks.push(d));
      res.on('end', () => {
        const imgDir = path.join(ROOT, 'criativos', 'png');
        if (!fs.existsSync(imgDir)) fs.mkdirSync(imgDir, { recursive: true });
        const filepath = path.join(imgDir, `${filename}.png`);
        fs.writeFileSync(filepath, Buffer.concat(chunks));
        console.log(`    [Imagem] Gerada com Fal.ai Flux: ${filename}.png`);
        resolve(filepath);
      });
    }).on('error', reject);
  });
}

// === AGENTE IMAGEM — OpenAI primeiro, Fal.ai como fallback ===

async function gerarImagem(prompt, filename) {
  const hasOpenAI = OPENAI_KEY && !OPENAI_KEY.includes('cole-sua');
  const hasFal = FAL_KEY && !FAL_KEY.includes('cole-sua');

  if (hasOpenAI) {
    try {
      return await gerarImagemOpenAI(prompt, filename);
    } catch (e) {
      console.log(`    [Imagem] OpenAI falhou, tentando Fal.ai...`);
    }
  }
  if (hasFal) {
    return await gerarImagemFal(prompt, filename);
  }
  throw new Error('Nenhuma API de imagem disponivel. Configure OPENAI_API_KEY ou FAL_KEY no .env');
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
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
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

    // --- POST /api/analisar — OPENROUTER (Claude 3.5 Sonnet gera roteiro) ---
    // Accepts both JSON and FormData (multipart)
    if (pathname === '/api/analisar' && req.method === 'POST') {
      const rawBody = await readBody(req);
      const contentType = req.headers['content-type'] || '';

      let inputUrl = '', objetivo = '', canal = '', extra = '', tons = '';

      if (contentType.includes('application/json')) {
        const json = JSON.parse(rawBody);
        inputUrl = (json.url || '').trim();
        objetivo = json.objetivo || '';
        canal = json.canal || '';
        extra = json.extra || '';
        tons = json.tons || '';
      } else {
        // Parse multipart form data (simple extraction)
        const boundary = contentType.split('boundary=')[1];
        if (boundary) {
          const parts = rawBody.split('--' + boundary);
          for (const part of parts) {
            const nameMatch = part.match(/name="([^"]+)"/);
            if (!nameMatch) continue;
            const name = nameMatch[0].match(/name="([^"]+)"/)[1];
            const valueMatch = part.split('\r\n\r\n');
            if (valueMatch.length < 2) continue;
            const value = valueMatch[1].replace(/\r\n--$/, '').trim();
            if (name === 'url') inputUrl = value;
            else if (name === 'objetivo') objetivo = value;
            else if (name === 'canal') canal = value;
            else if (name === 'extra') extra = value;
            else if (name === 'tons') tons = value;
            // Note: file uploads are saved but not parsed here for simplicity
          }
        }
      }

      if (!inputUrl) return sendJSON(res, { erro: 'URL nao informada' }, 400);

      // Campaign name from URL
      let nome = inputUrl.replace(/https?:\/\/(www\.)?/, '').replace(/[^a-z0-9]/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase();
      if (nome.length > 40) nome = nome.substring(0, 40);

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

    // --- POST /api/aprovar — OPENROUTER (prompts) + FAL.AI (Flux foto) + COMPOSITOR (layout final) ---
    if (pathname === '/api/aprovar' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const nome = body.campanha || '';
      const roteiroMd = lerArquivo(`roteiros/${nome}_roteiro.md`);

      if (!roteiroMd) return sendJSON(res, { erro: 'Roteiro nao encontrado' }, 404);

      // Parse roteiro fields
      const versaoA = extrairVersao(roteiroMd, '## Vers.o A');
      const versaoB = extrairVersao(roteiroMd, '## Vers.o B');

      // Extract global fields (localizacao, roi) from top of roteiro
      const locMatch = roteiroMd.match(/Localizacao[:\s]+(.+?)(?:\n|$)/i);
      const roiMatch = roteiroMd.match(/ROI[:\s]+(.+?)(?:\n|$)/i);
      const localizacao = locMatch ? locMatch[1].trim() : 'Florianópolis, SC';
      const roi = roiMatch ? roiMatch[1].trim() : '';

      console.log(`  Gerando prompts de imagem via OpenRouter para: ${nome}`);

      // Step 1: OpenRouter generates Flux prompts (photo only, no text)
      const respPrompts = await chamarAgenteTexto(
        `Voce e um diretor de arte especializado em marketing imobiliario de luxo no Brasil.
Crie prompts detalhados em INGLES para geracao de FOTOS com Flux AI.
IMPORTANTE: O prompt deve gerar apenas a FOTO/CENA, sem texto, sem overlay, sem layout.
A foto sera usada como hero image em um criativo composto depois.
Retorne APENAS JSON valido, sem markdown, sem explicacoes.`,

        `MARCA: Seazone - short stay premium no Brasil
ROTEIRO:
${roteiroMd}

Retorne APENAS este JSON:
{
  "versaoA": {
    "prompt": "photorealistic hero photograph for luxury real estate marketing, [cena da versao A em ingles: ambiente, arquitetura, iluminacao, mood], Brazilian beach property, golden hour lighting, cinematic composition, no text, no overlay, no graphics, landscape format, 4k, high quality",
    "filename": "${nome}_versao_a"
  },
  "versaoB": {
    "prompt": "photorealistic hero photograph for luxury real estate marketing, [cena da versao B em ingles: ambiente diferente, mood diferente], Brazilian beach property, natural light, cinematic composition, no text, no overlay, no graphics, landscape format, 4k, high quality",
    "filename": "${nome}_versao_b"
  }
}`
      );

      let prompts;
      try {
        const jsonMatch = respPrompts.match(/\{[\s\S]*\}/);
        prompts = JSON.parse(jsonMatch[0]);
      } catch (e) {
        return sendJSON(res, { erro: `Erro ao parsear prompts: ${e.message}` }, 500);
      }

      // Step 2: Generate photos (OpenAI first, Fal.ai fallback)
      console.log(`  Gerando fotos...`);
      const fotoUrls = {};

      for (const [versao, info] of Object.entries(prompts)) {
        try {
          // gerarImagem saves to disk and returns filepath
          const filepath = await gerarImagem(info.prompt, `${info.filename}_foto`);
          // For compositor, we need a file:// URL or base64
          const imgBuf = fs.readFileSync(filepath);
          const b64 = `data:image/png;base64,${imgBuf.toString('base64')}`;
          fotoUrls[versao] = { url: b64, ...info };
        } catch (e) {
          console.error(`  Erro foto ${versao}: ${e.message}`);
          return sendJSON(res, { erro: `Erro geracao imagem (${versao}): ${e.message}` }, 500);
        }
      }

      // Step 3: Compositor assembles final creative (photo + layout + text)
      console.log(`  Compondo criativos finais...`);
      const imagensGeradas = [];
      const versoes = { versaoA, versaoB };

      for (const [key, info] of Object.entries(fotoUrls)) {
        const v = versoes[key] || {};
        try {
          const outputPath = `criativos/png/${info.filename}.png`;
          await comporCriativo({
            fotoUrl: info.url,
            headline: v.headline || 'Invista com a Seazone',
            subheadline: v.subheadline || '',
            cta: v.cta || 'Saiba mais',
            localizacao: localizacao,
            nomeEmpreendimento: nome,
            dadoRoi: roi || '16,4%',
            outputPath
          });
          imagensGeradas.push(`${info.filename}.png`);
        } catch (e) {
          console.error(`  Erro compositor ${key}: ${e.message}`);
          // Fallback: just download the raw photo
          try {
            await gerarImagemFal(info.prompt || '', info.filename);
            imagensGeradas.push(`${info.filename}.png`);
          } catch (e2) {
            console.error(`  Fallback tambem falhou: ${e2.message}`);
          }
        }
      }

      console.log(`  ${imagensGeradas.length} criativos compostos com sucesso!`);
      return sendJSON(res, { ok: true, imagens: imagensGeradas });
    }

    // === STATIC FILES ===
    if (pathname === '/' || pathname === '/index.html') return sendFile(res, path.join(ROOT, 'index.html'));
    if (pathname.startsWith('/assets/')) return sendFile(res, path.join(ROOT, pathname.substring(1)));
    if (pathname.startsWith('/criativos/png/')) return sendFile(res, path.join(ROOT, pathname.substring(1)));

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
  console.log(`    Gemini 2.5 Flash: ${ok(GEMINI_KEY) ? 'Configurado (principal)' : 'Pendente'}`);
  console.log(`    OpenRouter:       ${ok(OPENROUTER_KEY) ? 'Configurado (backup)' : 'Pendente'}`);
  console.log(`  IMAGENS (criativos):`);
  console.log(`    OpenAI (gpt-image-1/DALL-E 3): ${ok(OPENAI_KEY) ? 'Configurado (principal)' : 'Pendente'}`);
  console.log(`    Fal.ai (Flux):                 ${ok(FAL_KEY) ? 'Configurado (backup)' : 'Pendente'}`);
  console.log(`  ─────────────────────────────────────\n`);
});
