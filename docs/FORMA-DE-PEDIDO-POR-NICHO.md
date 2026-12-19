# Forma de pedido por nicho do estabelecimento

Pedir pizza não é igual a pedir açaí. Esta funcionalidade deixa o lojista
escolher o **tipo do negócio** e, com isso, o **caminho de montagem** que o
cliente faz no cardápio: na pizzaria, tamanho → sabores (meio a meio) →
borda → adicionais; no açaí, copo → base → acompanhamentos incluídos (com
limite) → adicionais pagos → caldas; e assim por diante.

É como trocar o garçom que só pergunta "mais alguma coisa?" por um que sabe
perguntar o ponto da carne na hamburgueria e o tamanho do copo no açaí.

> **Regra de ouro:** loja que nunca escolheu nada continua **exatamente**
> como está hoje. Nada muda sem o lojista ver a prévia e confirmar.

---

## 1. Os 12 modelos

| Nicho (`id`)   | Como o cliente pede                                                                           |
| -------------- | --------------------------------------------------------------------------------------------- |
| `pizzaria`     | tamanho → sabores (1 a 4 frações, preço pelo maior ou pela média) → borda → adicionais → obs. |
| `acai`         | copo → base/creme → acompanhamentos incluídos (até 3) → adicionais pagos → caldas → obs.      |
| `hamburgueria` | lanche → ponto da carne → adicionais → retirar ingredientes → combo com bebida → obs.         |
| `japones`      | combinado → quantidade de peças → adicionais → acompanhamentos (shoyu, hashi...) → obs.       |
| `restaurante`  | prato/marmita → tamanho P/M/G → guarnições (até 3) → proteína → adicionais → obs.             |
| `pastelaria`   | sabor → reforço de recheio → molhos → combo com bebida → obs.                                 |
| `doceria`      | produto → tamanho ou peso → sabor/recheio → mensagem no bolo → data e horário → obs.          |
| `bebidas`      | produto → gelada ou natural → gelo e copos → kits/caixa fechada → obs.                        |
| `mercado`      | produto por unidade ou por peso (aproximado, com ajuste) → observação por item.               |
| `farmacia`     | produto → variação → receita/foto (opcional, nunca trava) → obs.                              |
| `cafeteria`    | produto → tamanho do copo → tipo de leite → adicionais → temperatura → obs.                   |
| `generico`     | produto → adicionais → observação (o fluxo de hoje).                                          |

O modelo é o ponto de partida: o lojista liga/desliga etapas, muda mínimo e
máximo, diz o que é obrigatório e dá preço às opções. **Nenhum modelo inventa
preço** — opção sugerida nasce com preço zero.

As opções vêm do que a loja **já cadastra** no painel (não existe cadastro
paralelo): tamanhos (`pizzeria_pizza_sizes`), bordas/variações e adicionais
(`menu_extras`), bebidas (`menu_products` do tipo bebida) e ingredientes do
produto. Quando a loja não tem aquele cadastro, entra a lista do modelo (que
o lojista edita).

## 2. Como o lojista escolhe e confirma

**Minha Loja → Comportamento → Tipo de estabelecimento e forma de pedido.**

1. Toca no nicho (cada um com ícone e uma frase de como o cliente pede).
2. Abre a **prévia**: o cardápio dele numa moldura de celular, com o fluxo do
   nicho. Ele toca nos produtos, monta, põe no carrinho (pode misturar pizza,
   açaí e bebida) e "finaliza" — vê a comanda como a cozinha veria. **Nenhum
   pedido é criado.** Se a loja não tem produto que se encaixe, aparecem
   produtos marcados **Exemplo**, que nunca são gravados.
3. **O que será ajustado:** a lista das categorias, cada uma com o fluxo
   sugerido e o motivo ("o nome combina com Pizzaria", "bebidas seguem no
   fluxo simples"). Ele pode trocar qualquer uma. Opcionalmente, troca também
   o layout do cardápio.
4. **"Aplicar esta forma de pedido".** Só aqui algo é gravado.

Depois: **Ajustar regras** (com prévia antes de salvar), **Revisar
categorias** e **Voltar ao genérico** (com confirmação).

## 3. O mapeamento dos produtos que já existem

- Nenhum produto é apagado, escondido, movido ou tem o preço alterado. O que
  muda é só **qual caminho de montagem** cada categoria usa.
- Pizzaria: os produtos das categorias de pizza passam a ser **sabores**, com
  o preço de cada tamanho (o preço por tamanho do produto, se cadastrado; senão
  o preço do tamanho — a mesma regra do configurador da Pizzaria Premium).
- Categoria de outro nicho reconhecida pelo nome (ex.: "Açaí" dentro de uma
  pizzaria) ganha o fluxo próprio dela, no **mesmo carrinho**.
- Bebidas ficam no fluxo simples (menos na adega, onde são o produto).
- Categoria que não se encaixa, e **categoria criada depois**, usa o fluxo
  genérico até o lojista revisar.
- Mercado/doceria: produto com "kg" no nome é sugerido para **venda por
  peso** (o preço cadastrado vira o preço do quilo; o valor é aproximado).

## 4. O contrato com o site (o que viaja)

A escolha fica em `pizzerias.site_settings.order_flow` e vai ao site pela
ficha da loja (o mesmo caminho do layout e da capa). Formato (versão 1):

```json
{
  "versao": 1,
  "nicho": "pizzaria",
  "aplicado_em": "2026-12-19T18:00:00.000Z",
  "origem": "painel",
  "categorias": { "<id da categoria>": "pizzaria", "<outra>": "acai" },
  "regras": { "max_fracoes": 2, "regra_preco_sabores": "maior_preco", "produtos_por_peso": [] },
  "ajustes": { "acai": { "acompanhamentos": { "max": 4 } } }
}
```

- `order_flow` ausente ou `null` = fluxo de hoje. `null` enviado pelo painel
  **apaga** a escolha no site (voltar ao genérico).
- Os ids de categoria são os do **painel**. O site precisa traduzir pelo
  `external_id`/vínculo que já usa na sincronização do cardápio.
- Regras, etapas, validação e preço estão em **`src/lib/site/formaDePedido.ts`**
  — sem banco, sem tela, só regra e conta. É para ter uma **cópia idêntica**
  no SiteCreatorFly (como já acontece com `menuBehavior.ts` e
  `motorDePreco.ts`).

### O pedido que chega

Cada item montado leva a fotografia `items[].montagem` (`RegistroDaMontagem`):
nicho, produto, uma linha por escolha (com preço em centavos), preço base,
unitário, quantidade, total, se o peso é aproximado e a `descricao` pronta
para a cozinha. O painel:

- **confere a conta** antes de gravar (`conferirItensRecebidos`): as escolhas
  somam o unitário, unitário × quantidade = total, o preço do item bate, e o
  subtotal é a soma dos itens. Conta que não fecha → pedido recusado (422);
- grava a `descricao` em `order_items.observations`;
- mostra cada escolha em uma linha no **card do pedido**, no **detalhe**, na
  **comanda impressa** e na resposta de **status pelo WhatsApp**.

Pedido sem `montagem` (todos os de hoje) aparece exatamente como antes.

## 5. Integração Muse

Leitura em `consultarLoja` (`forma_de_pedido`), modelos em
`listarFormasDePedido` e troca em `definirFormaDePedido`
(`PATCH /stores/{id}/order-flow`), com `dry_run` mostrando o impacto,
`versao_esperada` (409), `Idempotency-Key`, validação total antes de gravar e,
para **trocar o nicho**, o token da simulação. Detalhes em
`docs/INTEGRACAO-MUSE.md`. OpenAPI 1.2.0 (só acréscimos).

## 6. O que foi feito AQUI e o que falta no SiteCreatorFly

**Feito neste repositório (painel):**

- os 12 modelos, a configuração, o motor de montagem e preço, a descrição para
  a cozinha e a conferência do pedido (`src/lib/site/formaDePedido.ts`);
- a tela de escolha com prévia real, simulação de pedido, revisão do
  mapeamento, confirmação explícita, ajustes e volta ao genérico;
- a gravação e o envio ao site pela ficha da loja (painel e integração Muse);
- a leitura e exibição da montagem nos pedidos (painel, impressão, WhatsApp);
- testes automáticos por nicho, de mapeamento, de pedido e da integração.

**Falta no SiteCreatorFly (outro repositório):**

1. Copiar `src/lib/site/formaDePedido.ts` (trocando só o caminho do import do
   motor de pizza para `./pizza/motorDePreco`) e o teste.
2. Aceitar a chave `order_flow` em `site_settings` (o `mergeJsonbSettings` já
   guarda chaves desconhecidas; conferir que `null` apaga, como já faz para
   `entry_mode`).
3. No cardápio: ao tocar num produto, usar `nichoDaCategoria` para decidir o
   fluxo; se não for `generico`, abrir o montador por etapas com
   `fichaDoItem` + `montarItem` (uma decisão por vez, resumo e preço a cada
   toque, o que falta destacado sem apagar o resto).
4. No servidor do site, refazer `montarItem` com o cardápio oficial antes de
   aceitar o pedido, e enviar ao painel `items[].montagem =
registrarMontagem(...)` com `unit_price`/`quantity` iguais aos da montagem.
5. Farmácia: o envio da foto da receita (o painel aceita até 3 endereços
   `https`, opcionais).

**Enquanto o site não fizer a parte dele:** a escolha fica gravada e
publicada, mas o cardápio continua mostrando o fluxo de hoje e os pedidos
chegam como hoje. **Nenhuma loja quebra.** A prévia do painel já mostra
exatamente como vai ficar.
