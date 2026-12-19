import type { RegistroDaPizza } from "@/lib/pizza/motorDePreco";
import type { RegistroDaMontagem } from "@/lib/site/formaDePedido";

export type OrderItem = {
  name?: string;
  title?: string;
  product_name?: string;
  nome?: string;
  type?: string;
  flavors?: string[];
  selected_flavors?: string[];
  size?: string;
  crust?: string;
  borda?: string;
  ingredients?: string | string[];
  additions?: any[];
  adicionais?: any[];
  price?: number | string;
  total_price?: number | string;
  unit_price?: number | string;
  total?: number | string;
  qty?: number;
  quantity?: number;
  notes?: string;
  observations?: string;
  observacao?: string;
  item_notes?: string;
  /**
   * Fotografia da pizza montada no configurador: sabores com fração, borda,
   * adicionais, retirados, regra e preços em centavos, como estavam na hora
   * do pedido. Pedidos antigos não têm. Ver `lib/pizza/motorDePreco.ts`.
   */
  pizza?: RegistroDaPizza;
  /**
   * Fotografia do item montado no fluxo do nicho da loja (açaí, hambúrguer,
   * marmita, bolo...): cada escolha com o preço. Ver `lib/site/formaDePedido.ts`.
   */
  /** Item montado pela forma de pedido do nicho. Nome próprio porque `montagem` já é a receita da pizza que o site envia. */
  montagem_nicho?: RegistroDaMontagem;
};

export type Order = {
  id: string;
  order_number: number;
  tenant_id: string;
  customer_name: string;
  customer_phone: string;
  customer_address: string | null;
  neighborhood: string | null;
  items: OrderItem[] | unknown;
  total: number;
  delivery_fee: number;
  payment_method: string | null;
  change_for: number | null;
  notes: string | null;
  status: string;
  created_at: string;
  is_seen?: boolean;
  order_type?: string | null;
  service_mode?: string | null;
  fulfillment_type?: string | null;
  delivery_type?: string | null;
  table_number?: string | null;
  tableNumber?: string | null;
  mesa?: string | null;
  ticket_number?: string | null;
  payment_status?: string | null;
  /** Canal de entrada do pedido: site, whatsapp, ifood, manual… */
  source?: string | null;
  /** Garçom responsável, quando o pedido veio do salão. */
  waiter_id?: string | null;
  updated_at?: string;
};
