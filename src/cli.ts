#!/usr/bin/env node
// Linha de comando do canal de controle: o Felipe confirma, nega, entra em sites e acompanha
// o navegador da Alice sem o app. Fala com o gateway que já está rodando (node src/servidor.ts).
import { createInterface } from 'node:readline/promises';
import { lerConfig, tokenAdmin } from './config.ts';

const AJUDA = `Uso: node src/cli.ts <comando>

  estado                 parado ou não, modo e quantos pedidos esperam
  pendentes              confirmações e hand-offs esperando você
  confirmar <id>         faz a ação pedida
  negar <id>             recusa a ação (ou cancela um hand-off)
  devolvido <id>         avisa que você terminou o passo do hand-off
  entrar <site>          abre o site no navegador da Alice para você entrar com a sua conta
  logins                 sites em que você já entrou no perfil da Alice
  eventos                acompanha pedidos e desfechos ao vivo (Ctrl+C sai)
  parar | retomar        botão Parar`;

const base = `http://127.0.0.1:${lerConfig().controle}`;
const cab = { authorization: `Bearer ${tokenAdmin()}`, 'x-quem': 'felipe-cli' };

async function pedir(metodo: 'GET' | 'POST', caminho: string, corpo?: unknown) {
  let r: Response;
  try {
    r = await fetch(base + caminho, {
      method: metodo,
      headers: corpo ? { ...cab, 'content-type': 'application/json' } : cab,
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
  } catch {
    throw new Error(`O gateway não respondeu em ${base}. Ele está rodando? (node src/servidor.ts)`);
  }
  if (r.status === 401) throw new Error('Token de controle recusado (admin.token).');
  return r.json() as Promise<any>;
}

function mostrarPedido(p: any) {
  const quando = new Date(p.criado).toLocaleTimeString('pt-BR');
  const linhas = [`${p.tipo === 'hand_off' ? 'Passo seu' : 'Confirmar'} · ${p.dominio ?? p.url} · ${quando}`];
  linhas.push(`  ${p.efeito}`);
  for (const v of p.valores ?? []) linhas.push(`  texto: ${v}`);
  if (p.motivo && p.motivo !== p.efeito) linhas.push(`  por quê: ${p.motivo}`);
  if (p.vence) linhas.push(`  vence às ${new Date(p.vence).toLocaleTimeString('pt-BR')}`);
  linhas.push(`  id ${p.id}`);
  console.log(linhas.join('\n'));
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  switch (cmd) {
    case 'estado':
      return console.log(await pedir('GET', '/estado'));
    case 'pendentes': {
      const lista = await pedir('GET', '/pendentes');
      if (!lista.length) return console.log('Nada esperando você.');
      for (const p of lista) mostrarPedido(p);
      return;
    }
    case 'confirmar':
    case 'negar':
    case 'devolvido':
      if (!arg) throw new Error(`Falta o id: node src/cli.ts ${cmd} <id>`);
      return console.log(await pedir('POST', `/${cmd}/${encodeURIComponent(arg)}`));
    case 'logins': {
      const lista = await pedir('GET', '/logins');
      if (!lista.length) return console.log('Nenhum login no perfil da Alice ainda.');
      for (const l of lista) console.log(`${l.dominio} · desde ${new Date(l.desde).toLocaleDateString('pt-BR')}`);
      return;
    }
    case 'entrar': {
      if (!arg) throw new Error('Falta o site: node src/cli.ts entrar github.com');
      const r = await pedir('POST', '/entrar', { url: arg });
      if (r.status !== 'aguardando_usuario') return console.log(r);
      console.log(`Abri ${arg} no navegador da Alice. Entre com a sua conta lá.`);
      console.log('O Chrome dela não salva senha: fica só a sessão.');
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const resp = await rl.question('Aperte Enter quando terminar (ou digite "cancelar"): ');
      rl.close();
      if (resp.trim().toLowerCase() === 'cancelar') return console.log(await pedir('POST', `/negar/${r.id}`));
      await pedir('POST', `/devolvido/${r.id}`);
      return console.log('Pronto. O site entrou na lista de logins da Alice.');
    }
    case 'parar':
    case 'retomar':
      return console.log(await pedir('POST', `/${cmd}`));
    case 'eventos': {
      const r = await fetch(`${base}/eventos`, { headers: cab });
      if (!r.ok || !r.body) throw new Error(`Eventos indisponíveis (${r.status}).`);
      const dec = new TextDecoder();
      let resto = '';
      for await (const pedaco of r.body as any) {
        resto += dec.decode(pedaco, { stream: true });
        let i = resto.indexOf('\n\n');
        while (i >= 0) {
          const bloco = resto.slice(0, i);
          resto = resto.slice(i + 2);
          const dado = /^data: (.*)$/m.exec(bloco)?.[1];
          if (dado) {
            const e = JSON.parse(dado);
            if (e.tipo === 'pedido') mostrarPedido(e.pedido);
            else console.log(JSON.stringify(e));
          }
          i = resto.indexOf('\n\n');
        }
      }
      return;
    }
    default:
      console.log(AJUDA);
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
