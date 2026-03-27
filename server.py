# server.py — Versão Flask (requer Python 3 + pip install flask httpx fal-client python-dotenv)
# Este arquivo é referência. O servidor principal roda via Node.js (server.js).
# Para usar esta versão, instale Python e rode: python3 server.py

import os, re, glob, json, base64, urllib.request
from datetime import datetime
from flask import Flask, jsonify, request, send_from_directory
from dotenv import load_dotenv
import httpx
import fal_client

load_dotenv()

app = Flask(__name__, static_folder='.')

OPENROUTER_KEY = os.environ.get('OPENROUTER_API_KEY', '')
FAL_KEY = os.environ.get('FAL_KEY', '')
os.environ['FAL_KEY'] = FAL_KEY

def ler_arquivo(path):
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return f.read()
    except:
        return ''

def salvar_arquivo(path, conteudo):
    os.makedirs(os.path.dirname(path) if os.path.dirname(path) else '.', exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(conteudo)

def buscar_url(url):
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
        html = urllib.request.urlopen(req, timeout=10).read().decode('utf-8', errors='ignore')
        texto = re.sub(r'<[^>]+>', ' ', html)
        texto = re.sub(r'\s+', ' ', texto).strip()
        return texto[:5000]
    except:
        return f'Pagina dinamica (React/JS). URL fornecida: {url}'

def chamar_openrouter(system_prompt, user_prompt, max_tokens=1500):
    response = httpx.post(
        'https://openrouter.ai/api/v1/chat/completions',
        headers={
            'Authorization': f'Bearer {OPENROUTER_KEY}',
            'Content-Type': 'application/json',
            'HTTP-Referer': 'http://localhost:8080',
            'X-Title': 'Seazone Creative Machine'
        },
        json={
            'model': 'anthropic/claude-3.5-sonnet',
            'max_tokens': max_tokens,
            'messages': [
                {'role': 'system', 'content': system_prompt},
                {'role': 'user', 'content': user_prompt}
            ]
        },
        timeout=60
    )
    data = response.json()
    if 'error' in data:
        raise Exception(data['error'].get('message', 'Erro OpenRouter'))
    return data['choices'][0]['message']['content']

def gerar_imagem_fal(prompt, filename):
    resultado = fal_client.subscribe(
        'fal-ai/flux/dev',
        arguments={
            'prompt': prompt,
            'image_size': 'square_hd',
            'num_inference_steps': 28,
            'guidance_scale': 3.5,
            'num_images': 1,
            'enable_safety_checker': True
        }
    )
    img_url = resultado['images'][0]['url']
    req = urllib.request.Request(img_url, headers={'User-Agent': 'Mozilla/5.0'})
    img_data = urllib.request.urlopen(req).read()
    os.makedirs('criativos/png', exist_ok=True)
    filepath = f'criativos/png/{filename}.png'
    with open(filepath, 'wb') as f:
        f.write(img_data)
    return filepath

@app.route('/')
def index():
    return send_from_directory('.', 'index.html')

@app.route('/assets/<path:filename>')
def assets(filename):
    return send_from_directory('assets', filename)

@app.route('/criativos/png/<path:filename>')
def servir_png(filename):
    return send_from_directory('criativos/png', filename)

@app.route('/api/campanhas')
def campanhas():
    result = []
    for b in glob.glob('briefings/*.md'):
        if '_template' in b:
            continue
        nome = os.path.basename(b).replace('.md', '')
        imagens = glob.glob(f'criativos/png/{nome}*.png')
        roteiro = os.path.exists(f'roteiros/{nome}_roteiro.md')
        status = 'gerado' if imagens else ('roteiro' if roteiro else 'pendente')
        result.append({
            'nome': nome,
            'status': status,
            'imagens': len(imagens),
            'data': datetime.fromtimestamp(os.path.getmtime(b)).strftime('%d/%m/%Y')
        })
    return jsonify(result)

@app.route('/api/roteiro')
def roteiro():
    nome = request.args.get('campanha', '')
    conteudo = ler_arquivo(f'roteiros/{nome}_roteiro.md')
    if not conteudo:
        return jsonify({'erro': 'Roteiro nao encontrado'}), 404

    def extrair_versao(texto, marcador):
        match = re.search(rf'{marcador}.*?(?=## Vers|$)', texto, re.DOTALL | re.IGNORECASE)
        bloco = match.group(0) if match else texto
        def campo(c):
            m = re.search(rf'{c}[:\s]+(.+?)(?:\n|$)', bloco, re.IGNORECASE)
            return re.sub(r'\*+', '', m.group(1).strip()).strip() if m else ''
        return {
            'abordagem': campo('Abordagem'),
            'headline': campo('Headline'),
            'subheadline': campo('Subheadline'),
            'cta': campo('CTA'),
            'visual': campo('Descri..o visual') or campo('Descricao visual') or campo('Visual')
        }

    return jsonify({
        'versaoA': extrair_versao(conteudo, '## Vers.o A'),
        'versaoB': extrair_versao(conteudo, '## Vers.o B'),
        'raw': conteudo
    })

@app.route('/api/analisar', methods=['POST'])
def analisar():
    data = request.json
    url = data.get('url', '').strip()
    if not url:
        return jsonify({'erro': 'URL nao informada'}), 400

    nome = re.sub(r'https?://(www\.)?', '', url)
    nome = re.sub(r'[^a-z0-9]', '-', nome.lower())
    nome = re.sub(r'-+', '-', nome).strip('-')[:40]

    conteudo_url = buscar_url(url)
    brand = ler_arquivo('context/brand-context.md')
    skills = ler_arquivo('skills/skill-01-aida-plus.md')

    try:
        roteiro_md = chamar_openrouter(
            system_prompt=f'''Voce e um estrategista de marketing criativo especializado na Seazone, empresa brasileira de gestao de short stay.

CONTEXTO DA MARCA:
{brand}

SKILLS DE CRIACAO:
{skills}

Gere roteiros criativos para posts estaticos do Instagram. Seja direto e criativo.''',
            user_prompt=f'''URL do briefing: {url}

Conteudo da pagina:
{conteudo_url}

Gere o roteiro no formato EXATO abaixo. Nao adicione texto fora deste formato:

## Versao A
Abordagem: [nome curto da abordagem]
Headline: [frase impactante, maximo 8 palavras]
Subheadline: [complemento, maximo 15 palavras]
CTA: [chamada para acao, maximo 4 palavras]
Descricao visual: [cena detalhada para IA: ambiente, iluminacao, mood, cores Seazone]

## Versao B
Abordagem: [abordagem diferente]
Headline: [headline diferente, maximo 8 palavras]
Subheadline: [subheadline diferente, maximo 15 palavras]
CTA: [CTA diferente, maximo 4 palavras]
Descricao visual: [cena completamente diferente da versao A]'''
        )
    except Exception as e:
        return jsonify({'erro': f'Erro OpenRouter: {str(e)}'}), 500

    salvar_arquivo(f'briefings/{nome}.md', f'# Briefing: {nome}\nURL: {url}\n\nConteudo:\n{conteudo_url[:1000]}')
    salvar_arquivo(f'roteiros/{nome}_roteiro.md', roteiro_md)
    return jsonify({'ok': True, 'campanha': nome})

@app.route('/api/aprovar', methods=['POST'])
def aprovar():
    data = request.json
    nome = data.get('campanha', '')
    roteiro_md = ler_arquivo(f'roteiros/{nome}_roteiro.md')

    if not roteiro_md:
        return jsonify({'erro': 'Roteiro nao encontrado'}), 404

    try:
        resp_prompts = chamar_openrouter(
            system_prompt='''Voce e um diretor de arte especializado em marketing imobiliario de luxo no Brasil.
Crie prompts detalhados em INGLES para geracao de imagens com Flux AI.
Retorne APENAS JSON valido, sem markdown.''',
            user_prompt=f'''MARCA: Seazone - short stay premium no Brasil
ROTEIRO:
{roteiro_md}

Retorne APENAS este JSON:
{{
  "versaoA": {{
    "prompt": "photorealistic Instagram post, premium Brazilian beach real estate, [cena da versao A em ingles detalhada], navy blue and turquoise, lifestyle photography, golden hour, square format, 4k",
    "filename": "{nome}_versao_a"
  }},
  "versaoB": {{
    "prompt": "photorealistic Instagram post, premium Brazilian beach real estate, [cena da versao B em ingles detalhada], navy blue and coral, lifestyle photography, natural light, square format, 4k",
    "filename": "{nome}_versao_b"
  }}
}}'''
        )
        json_match = re.search(r'\{.*\}', resp_prompts, re.DOTALL)
        prompts = json.loads(json_match.group(0))
    except Exception as e:
        return jsonify({'erro': f'Erro ao gerar prompts: {str(e)}'}), 500

    imagens_geradas = []
    for versao, info in prompts.items():
        try:
            gerar_imagem_fal(info['prompt'], info['filename'])
            imagens_geradas.append(info['filename'] + '.png')
        except Exception as e:
            return jsonify({'erro': f'Erro Fal.ai: {str(e)}'}), 500

    return jsonify({'ok': True, 'imagens': imagens_geradas})

@app.route('/api/campanha', methods=['DELETE'])
def deletar():
    nome = request.args.get('nome', '')
    for f in glob.glob(f'briefings/{nome}.md'): os.remove(f)
    for f in glob.glob(f'roteiros/{nome}*.md'): os.remove(f)
    return jsonify({'ok': True})

@app.route('/api/imagens')
def imagens():
    return jsonify([os.path.basename(i) for i in sorted(glob.glob('criativos/png/*.png'))])

if __name__ == '__main__':
    print('Seazone Creative Machine em http://localhost:8080')
    app.run(port=8080, debug=False)
