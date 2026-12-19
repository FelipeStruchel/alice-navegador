/** Todo texto vindo da página volta embrulhado como conteúdo não confiável, com o domínio de origem. */
export function embrulhar(texto: string, dominio: string | null, max = 20000): string {
  const corte = texto.length > max ? texto.slice(0, max) + `\n[... cortado: ${texto.length - max} caracteres]` : texto;
  // a página não pode fechar o embrulho sozinha
  const seguro = corte.replace(/<(\/?conteudo_nao_confiavel)/gi, '<\u200b$1');
  return `<conteudo_nao_confiavel origem="${dominio ?? 'desconhecida'}">\n${seguro}\n</conteudo_nao_confiavel>`;
}
