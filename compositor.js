const { chromium } = require('playwright');
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

// === HELPERS ===

function carregarImagemBase64(fonte) {
  // Local file path
  if (!fonte.startsWith('http') && !fonte.startsWith('data:')) {
    const fullPath = path.isAbsolute(fonte) ? fonte : path.join(__dirname, fonte);
    if (fs.existsSync(fullPath)) {
      const buf = fs.readFileSync(fullPath);
      const ext = fullPath.match(/\.(png|webp)$/i) ? 'png' : 'jpeg';
      return Promise.resolve(`data:image/${ext};base64,${buf.toString('base64')}`);
    }
    return Promise.resolve('');
  }
  // Already base64
  if (fonte.startsWith('data:')) return Promise.resolve(fonte);
  // URL
  return new Promise((resolve) => {
    const mod = fonte.startsWith('https') ? https : http;
    const req = mod.get(fonte, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return carregarImagemBase64(res.headers.location).then(resolve);
      }
      const chunks = [];
      res.on('data', d => chunks.push(d));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const ext = buf[0] === 0x89 ? 'png' : 'jpeg';
        resolve(`data:image/${ext};base64,${buf.toString('base64')}`);
      });
    });
    req.on('error', () => resolve(''));
    req.on('timeout', () => { req.destroy(); resolve(''); });
  });
}

function lerArquivoBase64(filepath) {
  const full = path.join(__dirname, filepath);
  if (!fs.existsSync(full)) return '';
  const buf = fs.readFileSync(full);
  const ext = filepath.endsWith('.png') ? 'image/png' : 'font/truetype';
  return `data:${ext};base64,${buf.toString('base64')}`;
}

function esc(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// === HTML GENERATOR ===

function gerarHtmlCriativo({ fotoB64, headline, subheadline, cta, localizacao, dadoRoi, logoB64, fonteRegular, fonteBold }) {
  const temRoi = dadoRoi && dadoRoi.trim() !== '' && dadoRoi.trim().toLowerCase() !== 'n/a';

  const faixaRoi = temRoi ? `
    <div class="faixa-roi">
      <div class="roi-esquerda">
        <div class="roi-numero">${esc(dadoRoi)}</div>
        <div class="roi-label">ao ano</div>
      </div>
      <div class="roi-divisor"></div>
      <div class="roi-direita">
        de <strong>retorno líquido</strong> com<br>aluguel por temporada
      </div>
    </div>` : `
    <div class="faixa-roi faixa-cta">
      <div class="cta-texto">${esc(cta)}</div>
    </div>`;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
@font-face {
  font-family: 'SeazoneFont';
  src: url('${fonteRegular}') format('truetype');
  font-weight: 400;
}
@font-face {
  font-family: 'SeazoneFont';
  src: url('${fonteBold}') format('truetype');
  font-weight: 700;
}
* { margin: 0; padding: 0; box-sizing: border-box; }
body {
  width: 1080px; height: 1350px;
  font-family: 'SeazoneFont', 'Helvetica Neue', Arial, sans-serif;
  background: #00143D; overflow: hidden;
}
.criativo {
  width: 1080px; height: 1350px;
  display: flex; flex-direction: column;
}

/* TOPO */
.topo {
  width: 100%; height: 100px; background: #00143D;
  display: flex; align-items: center; justify-content: space-between;
  padding: 0 36px; flex-shrink: 0;
}
.pill-local {
  display: flex; align-items: center; gap: 10px;
  background: #fff; border-radius: 50px;
  padding: 10px 22px 10px 16px;
  font-size: 22px; font-weight: 700; color: #00143D;
  white-space: nowrap;
}
.pill-dot {
  width: 18px; height: 18px; border-radius: 50%;
  background: #FC6058; flex-shrink: 0;
}
.logo { height: 52px; width: auto; object-fit: contain; }

/* FOTO */
.foto-wrapper {
  width: 100%; flex: 1; position: relative;
  overflow: hidden; min-height: 0;
}
.foto { width: 100%; height: 100%; object-fit: cover; display: block; }
.foto-gradiente {
  position: absolute; bottom: 0; left: 0; right: 0; height: 180px;
  background: linear-gradient(to bottom, transparent, #00143D);
}

/* FAIXA HEADLINE */
.faixa-headline {
  width: 100%; background: #00143D;
  padding: 28px 36px 24px; flex-shrink: 0;
}
.headline-row {
  display: flex; align-items: flex-start; gap: 28px; margin-bottom: 16px;
}
.badge-lancamento {
  flex-shrink: 0; border: 2px solid #fff; border-radius: 8px;
  padding: 10px 22px; font-size: 18px; font-weight: 700;
  color: #fff; letter-spacing: 1px; white-space: nowrap; margin-top: 4px;
}
.headline-texto {
  font-size: 52px; font-weight: 700; color: #fff;
  line-height: 1.1; flex: 1;
}
.subheadline {
  font-size: 26px; font-weight: 700;
  color: rgba(255,255,255,0.85); line-height: 1.3; margin-top: 8px;
}

/* FAIXA ROI */
.faixa-roi {
  width: 100%; background: #0055FF; padding: 28px 36px;
  display: flex; align-items: center; gap: 0;
  flex-shrink: 0; min-height: 160px;
}
.roi-esquerda { flex-shrink: 0; padding-right: 36px; }
.roi-numero { font-size: 82px; font-weight: 700; color: #fff; line-height: 1; }
.roi-label { font-size: 20px; color: rgba(255,255,255,0.7); margin-top: 4px; }
.roi-divisor {
  width: 1px; height: 100px; background: rgba(255,255,255,0.25);
  margin-right: 36px; flex-shrink: 0;
}
.roi-direita { font-size: 34px; color: #fff; line-height: 1.3; flex: 1; }
.roi-direita strong { font-weight: 700; }
.faixa-cta { justify-content: center; }
.cta-texto { font-size: 60px; font-weight: 700; color: #fff; text-align: center; }

/* RODAPÉ */
.rodape {
  width: 100%; background: #00143D;
  padding: 18px 36px; flex-shrink: 0;
}
.disclaimer {
  font-size: 14px; color: rgba(255,255,255,0.5); line-height: 1.5;
}
</style>
</head>
<body>
<div class="criativo">

  <div class="topo">
    <div class="pill-local">
      <div class="pill-dot"></div>
      ${esc(localizacao)}
    </div>
    ${logoB64 ? `<img class="logo" src="${logoB64}">` : '<span style="color:#fff;font-size:32px;font-weight:700">seazone</span>'}
  </div>

  <div class="foto-wrapper">
    ${fotoB64 ? `<img class="foto" src="${fotoB64}">` : '<div style="width:100%;height:100%;background:#0A1628"></div>'}
    <div class="foto-gradiente"></div>
  </div>

  <div class="faixa-headline">
    <div class="headline-row">
      <div class="badge-lancamento">LANÇAMENTO</div>
      <div class="headline-texto">${esc(headline)}</div>
    </div>
    <div class="subheadline">${esc(subheadline)}</div>
  </div>

  ${faixaRoi}

  <div class="rodape">
    <div class="disclaimer">*Este material tem caráter exclusivamente informativo e não constitui promessa de rentabilidade futura ou garantia de retorno financeiro. Os resultados dependem da performance do empreendimento após sua conclusão. A Seazone não oferece garantia de rendimento fixo, retorno automático ou qualquer remuneração sobre capital investido.</div>
  </div>

</div>
</body>
</html>`;
}

// === MAIN COMPOSITOR ===

async function comporCriativo({
  fotoUrl,
  headline = 'Invista com a Seazone',
  subheadline = '',
  cta = 'Saiba mais',
  localizacao = 'Florianópolis, SC',
  nomeEmpreendimento = '',
  dadoRoi = '16,4%',
  outputPath
}) {
  // Load assets as base64
  const fotoB64 = await carregarImagemBase64(fotoUrl);
  const logoB64 = lerArquivoBase64('assets/logo-seazone.png');
  const fonteRegular = lerArquivoBase64('assets/fonts/seazone-font.ttf');
  const fonteBold = lerArquivoBase64('assets/fonts/seazone-font-bold.ttf');

  // Generate HTML
  const html = gerarHtmlCriativo({
    fotoB64, headline, subheadline, cta, localizacao, dadoRoi, logoB64, fonteRegular, fonteBold
  });

  // Save temp HTML
  const fullOutput = path.join(__dirname, outputPath);
  const outputDir = path.dirname(fullOutput);
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
  const htmlTmp = fullOutput.replace('.png', '_tmp.html');
  fs.writeFileSync(htmlTmp, html, 'utf-8');

  // Screenshot with Playwright
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
  await page.goto(`file://${path.resolve(htmlTmp)}`);
  await page.waitForTimeout(1500); // wait for fonts + images
  await page.screenshot({
    path: fullOutput,
    clip: { x: 0, y: 0, width: 1080, height: 1350 }
  });
  await browser.close();

  // Cleanup temp HTML
  fs.unlinkSync(htmlTmp);

  console.log(`  Criativo composto: ${outputPath}`);
  return outputPath;
}

// === TEST ===
if (require.main === module) {
  const fontsOk = {
    regular: fs.existsSync(path.join(__dirname, 'assets/fonts/seazone-font.ttf')),
    bold: fs.existsSync(path.join(__dirname, 'assets/fonts/seazone-font-bold.ttf'))
  };
  const logoOk = fs.existsSync(path.join(__dirname, 'assets/logo-seazone.png'));
  console.log('Compositor HTML+CSS+Playwright OK');
  console.log(`  Fonte regular: ${fontsOk.regular}`);
  console.log(`  Fonte bold:    ${fontsOk.bold}`);
  console.log(`  Logo:          ${logoOk}`);
  console.log(`  Renderização:  Playwright Chromium → PNG 1080x1350`);
}

module.exports = { comporCriativo, gerarHtmlCriativo };
