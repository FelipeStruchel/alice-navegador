"""Escreve o ``peca.json`` do catálogo da Alice para um release do navegador.

    python ferramentas/manifesto.py dist/alice-navegador-1.1.0.tar.gz v1.1.0 FelipeStruchel/alice-navegador

O pacote é o código (Node 24 roda TypeScript direto) com o package-lock; a Alice instala as dependências com o
npm dela (``npm ci --omit=dev --ignore-scripts``) e liga o navegador com as portas que ela escolheu. O arquivo vai
para ``pecas/navegador/peca.json`` do alice-conectores num PR.
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path


def main() -> None:
    pacote, tag, repo = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
    versao = tag.removeprefix("v")
    dados = pacote.read_bytes()
    peca = {
        "id": "navegador",
        "titulo": "Navegador da Alice",
        "versao": versao,
        "contrato": "alice.navegador/1",
        "fonte": f"github.com/{repo}",
        "descricao": "Deixa a Alice usar sites por você, num Chrome com perfil próprio, com o seu sim antes do que "
        "importa. Usa o Chrome que você já tem.",
        "pacotes": [
            {
                "plataforma": "todas",
                "url": f"https://github.com/{repo}/releases/download/{tag}/{pacote.name}",
                "sha256": hashlib.sha256(dados).hexdigest(),
                "tamanho": len(dados),
                "raiz": f"alice-navegador-{versao}",
            }
        ],
        "runtime": {"tipo": "node", "versao": "24"},
        "sob_demanda": True,
        "portas": {"porta": 9333, "controle": 7421, "mcp": 7422},
        # "edge" quando você escolhe usar o Microsoft Edge na tela "Falta o Chrome"
        "config": {"navegador": {"padrao": "chrome"}},
        "preparar": [["{npm}", "ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"]],
        "execucao": {
            "comando": ["{node}", "{pasta}/src/servidor.ts", "--http"],
            "ambiente": {
                "ALICE_NAV_CONFIG": "{dados}",
                "ALICE_NAV_PERFIL": "{dados}/perfil",
                "ALICE_NAV_PORTA": "{porta}",
                "ALICE_NAV_CONTROLE": "{porta.controle}",
                "ALICE_NAV_MCP_HTTP": "{porta.mcp}",
                "ALICE_NAV_NAVEGADOR": "{config.navegador}",
            },
        },
        "saude": {"tcp": True, "porta": "controle"},
        "espera_segundos": 30,
        "alice_minima": "0.1.0",
    }
    print(json.dumps(peca, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
