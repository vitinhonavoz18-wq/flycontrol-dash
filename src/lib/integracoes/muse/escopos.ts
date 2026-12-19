/**
 * Permissões que uma chave do Muse pode ter. Cada uma liga UMA porta.
 *
 * Nenhuma permissão mexe em dinheiro, troca dono, redefine senha ou apaga
 * conta — essas portas simplesmente não existem na integração.
 */
export const ESCOPOS = [
  "stores:read",
  "stores:write",
  "accounts:create",
  "menu:read",
  "menu:write",
  "menu:import",
  "menu:publish",
] as const;

export type Escopo = (typeof ESCOPOS)[number];

export const ROTULO_DO_ESCOPO: Record<Escopo, string> = {
  "stores:read": "Consultar lojas",
  "stores:write": "Editar perfil comercial da loja",
  "accounts:create": "Criar demonstrações e convidar lojistas",
  "menu:read": "Ler cardápios",
  "menu:write": "Editar itens do cardápio",
  "menu:import": "Importar cardápio em lote",
  "menu:publish": "Publicar no cardápio online",
};

export function ehEscopo(v: unknown): v is Escopo {
  return typeof v === "string" && (ESCOPOS as readonly string[]).includes(v);
}

export function escoposValidos(lista: unknown): Escopo[] {
  if (!Array.isArray(lista)) return [];
  return Array.from(new Set(lista.filter(ehEscopo)));
}
