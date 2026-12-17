// Paginação padrão das listagens da API (auditoria 17/12/2026, P1-4:
// listagens sem teto). Segue o padrão que /conversations já usava —
// query `pagina`/`por_pagina` e envelope { dados, total, pagina,
// por_pagina } — com teto máximo pra ninguém pedir a tabela inteira
// numa chamada só (por_pagina=100000 vira 100, não erro).
export const POR_PAGINA_PADRAO = 50;
export const POR_PAGINA_MAXIMO = 100;

export interface Paginado<T> {
  dados: T[];
  total: number;
  pagina: number;
  por_pagina: number;
  total_paginas: number;
}

export function normalizarPaginacao(
  pagina?: number,
  porPagina?: number,
  padrao = POR_PAGINA_PADRAO,
  maximo = POR_PAGINA_MAXIMO,
): { pagina: number; por_pagina: number; skip: number; take: number } {
  const paginaOk =
    Number.isFinite(pagina) && (pagina as number) >= 1
      ? Math.floor(pagina as number)
      : 1;
  const porPaginaOk =
    Number.isFinite(porPagina) && (porPagina as number) >= 1
      ? Math.min(Math.floor(porPagina as number), maximo)
      : padrao;
  return {
    pagina: paginaOk,
    por_pagina: porPaginaOk,
    skip: (paginaOk - 1) * porPaginaOk,
    take: porPaginaOk,
  };
}

export function montarPaginado<T>(
  dados: T[],
  total: number,
  pagina: number,
  porPagina: number,
): Paginado<T> {
  return {
    dados,
    total,
    pagina,
    por_pagina: porPagina,
    total_paginas: Math.max(1, Math.ceil(total / porPagina)),
  };
}

// Query params chegam como string; NaN/lixo viram undefined (cai no
// padrão) em vez de 500 no banco.
export function parsePagina(valor?: string): number | undefined {
  if (!valor) return undefined;
  const n = parseInt(valor, 10);
  return Number.isFinite(n) ? n : undefined;
}
