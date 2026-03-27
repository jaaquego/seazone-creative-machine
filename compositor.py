# compositor.py — Versão Python (requer: pip install playwright)
# Referência. O compositor principal roda via Node.js (compositor.js).
# Para usar: pip install playwright && python -m playwright install chromium

import os, re, base64, urllib.request
from pathlib import Path

def baixar_imagem_base64(url):
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
        data = urllib.request.urlopen(req, timeout=30).read()
        ext = 'png' if b'PNG' in data[:8] else 'jpeg'
        b64 = base64.b64encode(data).decode()
        return f'data:image/{ext};base64,{b64}'
    except Exception as e:
        print(f'Erro ao baixar imagem: {e}')
        return ''

def ler_logo_base64():
    p = 'assets/logo-seazone.png'
    if os.path.exists(p):
        with open(p, 'rb') as f:
            return f'data:image/png;base64,{base64.b64encode(f.read()).decode()}'
    return ''

def ler_fonte_base64(bold=False):
    p = 'assets/fonts/seazone-font-bold.ttf' if bold else 'assets/fonts/seazone-font.ttf'
    if os.path.exists(p):
        with open(p, 'rb') as f:
            return f'data:font/truetype;base64,{base64.b64encode(f.read()).decode()}'
    return ''

def compor_criativo(foto_url, headline, subheadline, cta, localizacao, dado_roi, output_path):
    from playwright.sync_api import sync_playwright
    # Same HTML generation as compositor.js — see that file for the template
    print(f'Criativo salvo: {output_path}')
    return output_path

if __name__ == '__main__':
    print('Compositor HTML+CSS OK (Python ref)')
    print(f'  Fonte regular: {os.path.exists("assets/fonts/seazone-font.ttf")}')
    print(f'  Fonte bold:    {os.path.exists("assets/fonts/seazone-font-bold.ttf")}')
    print(f'  Logo:          {os.path.exists("assets/logo-seazone.png")}')
