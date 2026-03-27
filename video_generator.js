const fs = require('fs');
const path = require('path');
const https = require('https');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
const { createFalClient } = require('@fal-ai/client');

const ROOT = __dirname;

// Load .env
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
const ELEVENLABS_KEY = process.env.ELEVENLABS_API_KEY || '';
const FAL_KEY = process.env.FAL_KEY || '';

ffmpeg.setFfmpegPath(ffmpegPath);
const fal = createFalClient({ credentials: FAL_KEY });

// === HELPERS ===

function lerArquivo(filepath) {
  const full = path.join(ROOT, filepath);
  try { return fs.readFileSync(full, 'utf-8'); } catch { return ''; }
}

function mkdirSafe(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// === GEMINI — Script de video ===

async function gerarScriptVideo(roteiroMd, duracao = 20, tom = 'sofisticado', extra = '') {
  const brand = lerArquivo('context/brand-context.md');

  const tomDescricao = {
    sofisticado: 'sofisticado, premium, elegante',
    urgencia: 'urgente, exclusivo, escassez',
    emocional: 'emocional, aspiracional, sonho',
    direto: 'direto, objetivo, dados concretos'
  }[tom] || 'sofisticado, premium';

  const numCenas = duracao <= 15 ? 2 : 3;
  const duracaoPorCena = Math.round(duracao / numCenas);
  const maxPalavras = duracao <= 15 ? 25 : duracao <= 20 ? 40 : 60;

  const systemInstruction = `Voce e um diretor de video especializado em marketing imobiliario brasileiro.
Crie scripts de narracao para videos curtos no formato Reels/Stories.
Tom: ${tomDescricao}. Voz em portugues brasileiro natural.

MARCA: ${brand}`;

  const cenasTemplate = Array.from({ length: numCenas }, (_, i) => `    {
      "numero": ${i + 1},
      "duracao_segundos": ${duracaoPorCena},
      "texto_tela": "${i < numCenas - 1 ? 'texto curto (max 5 palavras)' : 'CTA curto (max 4 palavras)'}",
      "prompt_visual": "cinematic real estate photograph, [descricao em ingles da cena ${i + 1}], ${i === 0 ? 'golden hour' : i === 1 ? 'natural light' : 'sunset aerial'}, Brazilian beach property, 4k, vertical format 9:16"
    }`).join(',\n');

  const userPrompt = `ROTEIRO DO CRIATIVO:
${roteiroMd}

${extra ? `INFORMACOES EXTRAS DO USUARIO:\n${extra}\n` : ''}
Crie um script de narracao dividido em ${numCenas} cenas para um video de ${duracao} segundos.
Tom: ${tomDescricao}.
Retorne APENAS este JSON valido:
{
  "naracao_completa": "texto completo da narracao em portugues brasileiro, tom ${tomDescricao}, max ${maxPalavras} palavras",
  "cenas": [
${cenasTemplate}
  ]
}`;

  const OPENROUTER_KEY = process.env.OPENROUTER_API_KEY || '';
  if (!OPENROUTER_KEY) throw new Error('OPENROUTER_API_KEY nao configurada no .env');

  console.log('    [Video Script] Usando OpenRouter (Claude 3.5 Sonnet)');
  const resp = await new Promise((resolve, reject) => {
    const postData = JSON.stringify({
      model: 'anthropic/claude-3.5-sonnet',
      max_tokens: 1500,
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: userPrompt }
      ]
    });
    const req = https.request({
      hostname: 'openrouter.ai', path: '/api/v1/chat/completions', method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENROUTER_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'http://localhost:8080',
        'X-Title': 'Seazone Creative Machine',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 60000
    }, (res) => {
      let body = '';
      res.on('data', d => body += d);
      res.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (data.error) return reject(new Error(data.error.message));
          resolve(data.choices[0].message.content);
        } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.write(postData);
    req.end();
  });
  console.log('    [Video Script] OpenRouter OK');
  const match = resp.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('JSON nao encontrado na resposta');
  return JSON.parse(match[0]);
}

// === ELEVENLABS — Narracao ===

function gerarAudioElevenLabs(texto, outputPath, voiceId = 'pNInz6obpgDQGcFmaJgB') {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify({
      text: texto,
      model_id: 'eleven_multilingual_v2',
      voice_settings: {
        stability: 0.5,
        similarity_boost: 0.75,
        style: 0.3,
        use_speaker_boost: true
      }
    });

    const req = https.request({
      hostname: 'api.elevenlabs.io',
      path: `/v1/text-to-speech/${voiceId}`,
      method: 'POST',
      headers: {
        'xi-api-key': ELEVENLABS_KEY,
        'Content-Type': 'application/json',
        'Accept': 'audio/mpeg',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 60000
    }, (res) => {
      if (res.statusCode !== 200) {
        let body = '';
        res.on('data', d => body += d);
        res.on('end', () => reject(new Error(`ElevenLabs ${res.statusCode}: ${body.substring(0, 200)}`)));
        return;
      }
      const chunks = [];
      res.on('data', d => chunks.push(d));
      res.on('end', () => {
        mkdirSafe(path.dirname(outputPath));
        fs.writeFileSync(outputPath, Buffer.concat(chunks));
        console.log(`    [Audio] Narracao gerada: ${outputPath}`);
        resolve(outputPath);
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('ElevenLabs timeout')); });
    req.write(postData);
    req.end();
  });
}

// === FAL.AI — Gerar frame de video ===

async function gerarFrameFal(prompt, outputPath) {
  const resultado = await fal.subscribe('fal-ai/flux/dev', {
    input: {
      prompt,
      image_size: 'portrait_4_3',
      num_inference_steps: 28,
      guidance_scale: 3.5,
      num_images: 1,
      enable_safety_checker: true
    }
  });

  const imgUrl = resultado.data.images[0].url;
  return new Promise((resolve, reject) => {
    const mod = imgUrl.startsWith('https') ? https : require('http');
    mod.get(imgUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      const chunks = [];
      res.on('data', d => chunks.push(d));
      res.on('end', () => {
        mkdirSafe(path.dirname(outputPath));
        fs.writeFileSync(outputPath, Buffer.concat(chunks));
        console.log(`    [Frame] Gerado: ${outputPath}`);
        resolve(outputPath);
      });
    }).on('error', reject);
  });
}

// === FFMPEG — Montar video ===

function montarVideo(frames, audioPath, outputPath, duracoes) {
  return new Promise((resolve, reject) => {
    mkdirSafe(path.dirname(outputPath));
    const tmpDir = path.join(ROOT, 'criativos', 'videos', '_tmp_' + Date.now());
    mkdirSafe(tmpDir);

    // Create concat file
    const concatFile = path.join(tmpDir, 'inputs.txt');
    let concatContent = '';
    frames.forEach((frame, i) => {
      const absPath = path.resolve(frame).replace(/\\/g, '/');
      concatContent += `file '${absPath}'\n`;
      concatContent += `duration ${duracoes[i] || 6}\n`;
    });
    // Repeat last frame
    const lastFrame = path.resolve(frames[frames.length - 1]).replace(/\\/g, '/');
    concatContent += `file '${lastFrame}'\n`;
    fs.writeFileSync(concatFile, concatContent);

    const videoRaw = path.join(tmpDir, 'video_raw.mp4');

    // Step 1: Create slideshow
    const cmd1 = ffmpeg()
      .input(concatFile)
      .inputOptions(['-f', 'concat', '-safe', '0'])
      .videoFilters('scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,format=yuv420p')
      .outputOptions(['-r', '30', '-c:v', 'libx264', '-preset', 'fast', '-crf', '23'])
      .output(videoRaw);

    cmd1.on('end', () => {
      // Step 2: Add audio
      const cmd2 = ffmpeg()
        .input(videoRaw)
        .input(path.resolve(audioPath))
        .outputOptions(['-c:v', 'copy', '-c:a', 'aac', '-shortest'])
        .output(path.resolve(outputPath));

      cmd2.on('end', () => {
        // Cleanup tmp
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
        console.log(`    [Video] Montado: ${outputPath}`);
        resolve(outputPath);
      });
      cmd2.on('error', (err) => {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
        reject(new Error(`FFmpeg audio merge: ${err.message}`));
      });
      cmd2.run();
    });
    cmd1.on('error', (err) => {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
      reject(new Error(`FFmpeg slideshow: ${err.message}`));
    });
    cmd1.run();
  });
}

// === MAIN — Gerar video completo ===

async function gerarVideo(nomeCampanha, roteiroMd, fotosLocais = null, duracao = 20, tom = 'sofisticado', extra = '', cenasEditadas = null) {
  console.log(`\n  Gerando video para: ${nomeCampanha}`);

  // Step 1: Use edited cenas or generate with Gemini
  let script;
  if (cenasEditadas && cenasEditadas.length > 0) {
    console.log(`  [1/4] Usando ${cenasEditadas.length} cenas editadas pelo usuario`);
    const narracaoCompleta = cenasEditadas.map(c => c.narracao).join('. ');
    script = { naracao_completa: narracaoCompleta, cenas: cenasEditadas };
  } else {
    console.log(`  [1/4] Gerando script com Gemini (${duracao}s, tom: ${tom})...`);
    script = await gerarScriptVideo(roteiroMd, duracao, tom, extra);
    console.log(`    Narracao: "${script.naracao_completa.substring(0, 60)}..."`);
  }
  console.log(`    Cenas: ${script.cenas.length}`);

  const tmpDir = path.join(ROOT, 'criativos', 'videos', `${nomeCampanha}_tmp`);
  mkdirSafe(tmpDir);
  mkdirSafe(path.join(ROOT, 'criativos', 'videos'));

  // Step 2: ElevenLabs gera narracao
  console.log('  [2/4] Gerando narracao com ElevenLabs...');
  const audioPath = path.join(tmpDir, 'narracao.mp3');
  const textoNarracao = script.naracao_completa || script.cenas.map(c => c.narracao).join('. ');
  await gerarAudioElevenLabs(textoNarracao, audioPath);

  // Step 3: Gera ou usa fotos para cada cena
  console.log('  [3/4] Preparando frames...');
  const frames = [];
  const duracoes = [];

  for (let i = 0; i < script.cenas.length; i++) {
    const cena = script.cenas[i];
    duracoes.push(cena.duracao_segundos || cena.duracao || 5);

    if (fotosLocais && fotosLocais.length > 0) {
      // Usa foto real do usuario
      const foto = fotosLocais[i % fotosLocais.length];
      frames.push(foto);
      console.log(`    Cena ${i + 1}: foto local ${path.basename(foto)}`);
    } else {
      // Gera com Fal.ai
      const framePath = path.join(tmpDir, `cena_${i + 1}.png`);
      await gerarFrameFal(cena.prompt_visual || cena.visual, framePath);
      frames.push(framePath);
    }
  }

  // Step 4: Monta video
  console.log('  [4/4] Montando video com FFmpeg...');
  const outputPath = path.join(ROOT, 'criativos', 'videos', `${nomeCampanha}.mp4`);
  await montarVideo(frames, audioPath, outputPath, duracoes);

  // Salva script como referencia
  const scriptPath = path.join(ROOT, 'roteiros', `${nomeCampanha}_video_script.json`);
  fs.writeFileSync(scriptPath, JSON.stringify(script, null, 2), 'utf-8');

  // Cleanup tmp
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}

  console.log(`  Video pronto: ${outputPath}\n`);
  return { outputPath, script };
}

// === TEST ===
if (require.main === module) {
  const ok = (k) => k && !k.includes('cole-sua');
  console.log('Video Generator OK — Node.js');
  console.log(`  Gemini:      ${ok(GEMINI_KEY) ? 'Configurado' : 'Pendente'}`);
  console.log(`  ElevenLabs:  ${ok(ELEVENLABS_KEY) ? 'Configurado' : 'Pendente'}`);
  console.log(`  Fal.ai:      ${ok(FAL_KEY) ? 'Configurado' : 'Pendente'}`);
  console.log(`  FFmpeg:       ${ffmpegPath}`);
}

module.exports = { gerarVideo };
