# Integração Muse → FlyDelivery

O agente Muse fala com o painel FlyDelivery por uma porta própria, com uma
chave própria. Com ela o Muse monta demonstrações de cardápio para
prospects, convida o lojista a criar a conta e altera cardápios de lojas
autorizadas — sem abrir o painel a cada pedido.

> **Estado honesto:** o código está pronto e testado em ambiente isolado. O
> Muse só pode ser considerado **conectado** depois de uma chamada real dele
> com a chave (a tela Integrações → Muse mostra "Último uso").

---

## 1. Os dados que vão para o Muse

| Nome no Muse           | Valor                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| `FLYDELIVERY_BASE_URL` | `https://flydelivery.app/api/integrations/muse/v1`                                                  |
| `FLYDELIVERY_API_KEY`  | gerada em **Admin → Integrações → Muse** (aparece 1 vez)                                            |
| Contrato (OpenAPI 3.1) | `https://flydelivery.app/api/integrations/muse/v1/openapi.json` (cópia em `docs/muse-openapi.json`) |

Toda chamada leva o cabeçalho:

```
Authorization: Bearer <FLYDELIVERY_API_KEY>
```

Escritas (POST/PATCH) levam também `Idempotency-Key: <texto único por pedido>`.

**Nunca** vão para o Muse: chaves do Supabase, senhas, `api_key` de loja,
`menu_sync_token`, segredos do CRM. A API não devolve nenhum deles.

---

## 2. Como gerar a chave (administrador global)

1. Entre no painel com a conta de administrador da plataforma.
2. Menu **Administração global → Integrações → Muse**.
3. Em **Emitir nova chave**: dê um nome (ex.: "Muse — operação"), marque as
   permissões, escolha as lojas (ou deixe só "incluir lojas criadas pela
   integração"), e, se quiser, uma validade.
4. Clique **Emitir chave**. A chave aparece **uma vez** numa janela, com o
   botão **Copiar chave**. Cole direto no gerenciador de credenciais do Muse.
5. Feche a janela. Dali em diante a tela mostra só `fdk_live_abcd••••`.

Permissões disponíveis (marque só o necessário):

| Permissão         | Deixa o Muse…                                             |
| ----------------- | --------------------------------------------------------- |
| `stores:read`     | localizar e consultar lojas autorizadas                   |
| `stores:write`    | editar dados comerciais e visuais da loja                 |
| `accounts:create` | montar demonstrações e convidar o lojista a criar a conta |
| `menu:read`       | ler o cardápio                                            |
| `menu:write`      | alterar itens (preço, pausar, reativar, arquivar, criar)  |
| `menu:import`     | importar cardápio em lote                                 |
| `menu:publish`    | publicar no cardápio online e conferir lá                 |

O que a chave **nunca** faz, mesmo com todas as permissões: emitir chaves,
aumentar as próprias permissões, se autorizar em lojas, mexer em finanças,
trocar dono, redefinir senha ou excluir conta.

Botões de cada chave: **Testar conexão** (sem gravar nada), **Histórico**,
**Trocar chave** (a antiga para na hora, permissões e lojas vão para a nova),
**Suspender / Reativar**, **Revogar** (definitivo).

---

## 3. Como cadastrar no Muse

O suporte do Muse a HTTP autenticado/OpenAPI **não pôde ser verificado** daqui
(não temos acesso ao Muse). Há três caminhos, do melhor para o mais simples:

1. **Muse importa OpenAPI:** aponte para a URL do contrato acima e configure a
   autenticação "Bearer token" com a credencial `FLYDELIVERY_API_KEY`.
2. **Muse tem "ferramenta HTTP" genérica:** cadastre `FLYDELIVERY_BASE_URL` e
   `FLYDELIVERY_API_KEY` no gerenciador de credenciais e use os exemplos da
   seção 5 (método, caminho, cabeçalhos e corpo JSON).
3. **Muse não chama HTTP:** use uma ponte que chama — por exemplo um fluxo no
   n8n (nó "HTTP Request", credencial do tipo _Header Auth_ com
   `Authorization: Bearer …`) que o Muse aciona. A credencial fica guardada no
   n8n, não no texto do Muse.

Primeiro teste (não grava nada):

```bash
curl -s https://flydelivery.app/api/integrations/muse/v1/ping -H "Authorization: Bearer $FLYDELIVERY_API_KEY"
```

Resposta esperada: `"ok": true`, a lista de permissões e quantas lojas a chave
alcança. Depois disso a tela do admin passa a mostrar o "Último uso".

### Restringir a operadores autorizados

- Guarde a chave **só** no gerenciador de credenciais do Muse (ou do n8n). Não
  cole em conversa, planilha, e-mail ou WhatsApp.
- No Muse, deixe a ferramenta/credencial do FlyDelivery disponível apenas para
  os usuários ou workspaces da equipe comercial que podem operar lojas.
- Uma chave por uso: uma só de leitura/demonstração para o comercial, outra
  com `menu:write`/`menu:publish` para quem atende lojistas.
- Validade curta para chaves de teste; **Revogar** quando alguém sair.
- Limite por minuto (padrão 60) segura um laço descontrolado.

---

## 4. O que cada estado significa

| Estado                    | Quer dizer                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `simulacao`               | só mostrou o antes/depois (`dry_run: true`); nada foi gravado                       |
| `rascunho`                | demonstração guardada; não é loja, não cobra, não recebe pedido                     |
| `aguardando_ativacao`     | convite enviado / conta criada mas sem cardápio online ainda                        |
| `salvo_no_painel`         | gravado no painel; não foi enviado ao site (sem `menu:publish` ou `publicar:false`) |
| `sincronizacao_pendente`  | gravado no painel; parte não chegou ao site. Chame `POST /stores/{id}/publish`      |
| `publicado`               | gravado e **conferido** no cardápio online                                          |
| `enviado_sem_conferencia` | o site aceitou, mas não devolveu a ficha para conferir (só na capa)                 |

Dinheiro: **todo campo `*_centavos` é inteiro em centavos** (`4990` = R$ 49,90).
Também é aceito `preco_texto: "R$ 49,90"`; se vierem os dois e discordarem,
o item é recusado. Preço que o Muse não conseguiu ler vai como
`preco_ilegivel: true` — nunca como zero. Nada é descartado em silêncio: cada
recusa volta com o caminho da linha (`categorias[1].itens[3]`) e o motivo.

Preço por tamanho (pizzas) é conferido no site apenas no preço-base; quando a
resposta traz `verificacao.nivel = "parcial"`, a observação diz o que não deu
para conferir de fora.

---

## 5. Os três pedidos do dia a dia

### "Monte uma demonstração para a Pizzaria Horizonte com este PDF"

O Muse lê o PDF e manda o cardápio estruturado (modelo em
`GET /modelo-cardapio`):

```http
POST /demos
Idempotency-Key: demo-horizonte-001
{
  "ref": "pizzaria-horizonte",
  "loja": { "nome": "Pizzaria Horizonte", "cidade": "Salvador", "telefone": "71999990000" },
  "cardapio": {
    "tamanhos": [ { "nome": "Média", "preco_centavos": 4490 }, { "nome": "Grande", "preco_texto": "R$ 54,90" } ],
    "categorias": [
      { "nome": "Pizzas", "pizza": true,
        "itens": [ { "ref": "calabresa", "nome": "Calabresa", "precos_por_tamanho_centavos": { "Média": 4490, "Grande": 4990 } } ] }
    ],
    "bebidas": [ { "nome": "Coca-Cola 2 L", "preco_centavos": 1400 } ]
  }
}
```

Resposta (resumo): `201`, `"estado": "rascunho"`, `previa.url` =
`https://flydelivery.app/previa/<token>` (privada, sem pedidos, fora de busca,
vale 7 dias). Repetir com a mesma `Idempotency-Key` devolve a mesma demo, sem o
link — para outro link, `POST /demos/{id}/preview`.

### "O cliente fechou. Crie a conta e aproveite o cardápio"

```http
POST /demos/{id}/invite
Idempotency-Key: convite-horizonte-001
{ "email": "dono@exemplo.com", "nome": "Nome do Responsável", "whatsapp": "71999990000" }
```

Resposta: `convite.url` = `https://flydelivery.app/convite/<token>`. O
responsável abre, cai no **cadastro oficial** já preenchido, define a própria
senha, escolhe o plano, aceita os termos e paga se o plano exigir — nada disso
é feito pelo Muse. Quando o cadastro termina, o cardápio da demonstração entra
na loja nova sozinho e a loja passa a ser autorizada para a chave (se
"incluir lojas criadas" estiver ligado). Acompanhe com `GET /demos/{id}`
(`pendencias` diz exatamente o que falta). Com a loja ativa:
`POST /stores/{loja}/publish` envia ao cardápio online e devolve o link oficial
(`https://cardapio.flydelivery.app/<loja>`).

### "Na unidade Pituba, altere só a Calabresa grande para R$ 49,90 e pause a Coca-Cola de 2 L"

1. `GET /stores?busca=pituba` → se vier `"ambiguo": true`, o Muse pergunta qual.
2. (opcional) mesmo pedido com `"dry_run": true` para ver o antes/depois.
3. Aplicar:

```http
POST /stores/{loja}/catalog/changes
Idempotency-Key: pituba-2026-12-19-001
{
  "alteracoes": [
    { "acao": "alterar_preco", "alvo": { "nome": "Calabresa" }, "tamanho": "Grande", "preco_texto": "R$ 49,90" },
    { "acao": "pausar", "alvo": { "nome": "Coca-Cola 2 L" } }
  ]
}
```

Resposta (resumo):

```json
{
  "ok": true,
  "estado": "publicado",
  "resultados": [
    {
      "acao": "alterar_preco",
      "status": "ok",
      "diferencas": [
        { "campo": "preco_centavos[Grande]", "antes": "R$ 54,90", "depois": "R$ 49,90" }
      ]
    },
    {
      "acao": "pausar",
      "status": "ok",
      "diferencas": [{ "campo": "disponivel", "antes": true, "depois": false }]
    }
  ],
  "link_do_cardapio": "https://cardapio.flydelivery.app/<loja>",
  "operacao_id": "…"
}
```

Só a Grande muda; Média, outras pizzas e outras unidades ficam intactas.

### Regras de proteção que o Muse vai encontrar

- Loja não autorizada → `404` (igual a loja inexistente).
- Corpo citando outra loja → `400 lojas_misturadas`.
- Mesma `Idempotency-Key` com conteúdo diferente → `422 idempotency_key_reutilizada`.
- Item alterado pelo lojista depois da leitura (`versao_esperada`) → `conflito`, nada sobrescrito.
- Arquivar mais de 5 itens de uma vez ou `modo: "substituir"` → primeiro
  `dry_run: true`, que devolve `confirmacao.token` (30 min, preso à loja e à
  versão do cardápio); depois o mesmo pedido com `"confirmacao": "<token>"`.
  Substituição arquiva (não apaga) o que não veio, apenas nos tipos enviados.
- Chave suspensa `403`, revogada/vencida `401`, excesso `429`.

### Imagens e itens que não vão para o site

- `imagem_url` muda por `acao: "alterar"` em **categoria, produto, bebida,
  combo e adicional** (borda não tem foto). Adicional também aceita
  `imagem_url` em `acao: "criar"`. O `dry_run` mostra o antes/depois igual aos
  outros campos.
- Itens arquivados que nunca chegaram ao site, ou produtos sem categoria,
  **não travam mais a publicação**: saem da fila com o motivo e aparecem em
  `publicacao.ignorados`. O resto (categorias, imagens, layout, capa) é
  publicado normalmente. Quando o produto ganhar uma categoria, ele volta para
  a fila sozinho na próxima alteração.
- Se a leitura do site não informa a imagem de categorias/adicionais, a
  conferência vem como `parcial`, com a observação dizendo isso.

> **Atenção (SiteCreatorFly):** o card agregador "Bebidas" do cardápio online
> é montado pelo site e hoje sempre mostra o emoji 🍺, mesmo com a categoria
> "Bebidas" com imagem publicada. A imagem chega ao site; a correção do card é
> no repositório `conectfly` (ver PR da issue 67).

### "Coloque este vídeo na capa do cardápio da unidade Pituba"

A capa (o "hero", atrás do nome da loja) é a mesma da aba **Minha Loja →
Capa do Cardápio**: mesmos campos, mesma pasta de arquivos, mesma
sincronização com o site. Permissão: **Editar perfil comercial**
(`stores:write`); para aparecer no cardápio online, também **Publicar**
(`menu:publish`).

1. Ler o estado atual: `GET /stores/{id}` → campo `capa`
   (`tipo`: `video` / `imagem` / `nenhum`, `video_url`, `imagem_url`,
   `programacao_ativa`, `versao`).
2. Enviar o arquivo: `POST /stores/{id}/hero/media` com o **arquivo cru** no
   corpo e `Content-Type: video/mp4` (ou `video/webm`, `image/jpeg`,
   `image/png`, `image/webp`) + `Idempotency-Key`. Devolve `midia.midia_id`.
   **Isso ainda não muda a capa.**
   - Limites: vídeo até **25 MB** e até **60 s** (duração conferida em MP4;
     em WEBM não dá para ler e a resposta avisa); imagem até **10 MB**.
   - O formato é conferido pelo conteúdo do arquivo, não pelo nome. MOV
     (formato da Apple) é recusado: não toca em todo celular.
   - O mesmo arquivo enviado de novo devolve o mesmo `midia_id`, sem cópia.
   - Alternativa sem envio: em vez de `midia_id`, mandar
     `{"url": "https://..."}` direto no passo 3 — o FlyDelivery baixa,
     confere e guarda (só endereços https públicos).
3. Aplicar: `PATCH /stores/{id}/hero` com `Idempotency-Key`:

```json
{
  "tipo": "video",
  "video": { "midia_id": "muse-3f2a9c0e1b7d4a6f8e2c1d0b9a8f7e6d.mp4" },
  "imagem": { "url": "https://exemplo.com.br/foto-da-capa.jpg" },
  "versao_esperada": "<capa.versao lida no passo 1>",
  "dry_run": true
}
```

Com `dry_run: true` volta só o antes/depois. Repetir sem `dry_run`
aplica. Com vídeo, a `imagem` é a que aparece enquanto o vídeo carrega
(omitida = mantém a atual; `null` = tira). `{"tipo": "imagem", "imagem": {...}}`
troca para foto; `{"tipo": "nenhum"}` remove a capa.

4. Resposta: `estado: "publicado"` só depois de conferir a capa na ficha que
   o site devolve ao gravar (`publicacao.capa_no_site.nivel = "completa"`).
   Se o site estiver fora: `sincronizacao_pendente` → `POST /stores/{id}/publish`.

No site, o vídeo toca em repetição, sem som e dentro da página
(`autoplay muted loop playsinline`), com a imagem da capa como pôster. Se a
loja tiver **capas programadas por horário**, a resposta avisa: a capa
definida aqui é a padrão, usada fora desses horários.

### "Na Pituba, mostre 2 produtos por linha no celular, card amplo e foto quadrada"

O layout dos cards é o mesmo do editor **Minha Loja → Comportamento →
Layout do Cardápio**: fica em `site_settings.card_layout` da loja e vai ao
site pela mesma sincronização da ficha. Permissão: **Editar perfil
comercial** (`stores:write`); para aparecer no cardápio online, também
**Publicar** (`menu:publish`). Contrato: versão **1.2.0** (só acréscimos).

1. Ler: `GET /stores/{id}` → campo `layout` (`configurado`, `valores`,
   `rascunho_no_painel`, `publicacao`, `versao`). Loja que nunca configurou
   vem com `configurado: false` e os valores do padrão.
2. Simular e aplicar: `PATCH /stores/{id}/layout` com `Idempotency-Key`:

```json
{
  "layout": { "colunas_celular": 2, "densidade": "amplo", "formato_foto": "quadrada" },
  "versao_esperada": "<layout.versao lida no passo 1>",
  "dry_run": true
}
```

| Campo                                                                             | Valores                                                    |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `colunas_celular`                                                                 | 1, 2, 3, 4                                                 |
| `colunas_computador`                                                              | 2, 3, 4, 5, 6 (diminui sozinho em telas menores)           |
| `densidade`                                                                       | `compacto`, `normal`, `amplo` (amplo: nome sempre inteiro) |
| `formato_foto`                                                                    | `quadrada` (1:1), `retrato` (4:5), `paisagem` (16:9)       |
| `linhas_nome`                                                                     | 1, 2 (reticências só no fim, nunca palavra partida)        |
| `mostrar_descricao`, `destacar_preco`, `mostrar_indisponivel`, `imagem_categoria` | true / false                                               |
| `categorias`                                                                      | `grade`, `lista` (faixa que desliza)                       |

- Campos omitidos ficam como estão; `"layout": null` volta ao padrão.
- Qualquer valor errado recusa o pedido inteiro (422, erro por campo, ex.:
  `layout.colunas_celular`). Nada é gravado pela metade.
- `dry_run` devolve `antes`, `depois` e `diferencas` sem gravar.
- `versao_esperada` diferente da atual → 409, nada sobrescrito.
- Um rascunho não publicado do lojista no editor é substituído (a resposta
  da leitura avisa com `rascunho_no_painel: true` antes).
- `estado: "publicado"` só depois de conferir o layout na ficha devolvida
  pelo site (`publicacao.layout_no_site`). Site fora: `sincronizacao_pendente`
  → `POST /stores/{id}/publish`.
- `mostrar_indisponivel: true` faz aparecer, apagado e com o selo
  "Indisponível", **todo** produto com a chave desligada — inclusive os que
  o Muse arquivou (no site, pausado e arquivado são a mesma chave).

---

### "Na Pituba, o cliente tem que montar a pizza por tamanho e sabores"

A **forma de pedido por nicho** é a mesma da seção **Minha Loja →
Comportamento → Tipo de estabelecimento e forma de pedido**: a chave
`order_flow` dentro das configurações da loja, enviada ao site pela mesma
ficha da loja. Permissão: **Editar perfil comercial** (`stores:write`); para
chegar ao cardápio online, também **Publicar** (`menu:publish`).

Os nichos: `pizzaria`, `acai`, `hamburgueria`, `japones`, `restaurante`,
`pastelaria`, `doceria`, `bebidas`, `mercado`, `farmacia`, `cafeteria`,
`generico`. As etapas de cada um: `GET /order-flow/models`
(listarFormasDePedido).

1. Ler o estado atual: `GET /stores/{id}` → campo `forma_de_pedido`
   (`nicho`, `escolhido`, `categorias`, `regras`, `ajustes`, `versao`). Loja
   que nunca escolheu: `nicho: "generico"`, `escolhido: false` — e o
   cardápio dela funciona exatamente como sempre.
2. **Simular (obrigatório para trocar o nicho):** `PATCH /stores/{id}/order-flow`
   com `Idempotency-Key`:

```json
{
  "nicho": "pizzaria",
  "versao_esperada": "<forma_de_pedido.versao lida no passo 1>",
  "dry_run": true
}
```

   A resposta traz o `impacto`: para que fluxo vai cada categoria (antes e
   depois, com o motivo), quantos produtos ganham fluxo próprio, quantos
   ficam no genérico e `produtos_removidos: 0` — sempre zero, nenhum produto
   é apagado, escondido ou tem preço alterado. Traz também
   `confirmacao.token` (vale 30 minutos). **Mostre o impacto ao lojista.**
3. Aplicar: repetir **o mesmo pedido**, sem `dry_run`, com
   `"confirmacao": "<token>"`. Sem o token (ou se a loja mudou nesse meio
   tempo) volta `409 confirmacao_necessaria` e nada é gravado. É o "vi a
   prévia e confirmo" da tela do painel.
   - `categorias`: `{ "<id da categoria>": "<nicho>" }` troca a sugestão
     automática (ids de consultarCardapio). Ex.: mandar o açaí de uma
     pizzaria para o fluxo genérico.
   - `regras`: frações da pizza (`max_fracoes` 1 a 4), preço pelo maior
     sabor ou pela média (`regra_preco_sabores`), peso mínimo/máximo/passo e
     `produtos_por_peso`.
   - `ajustes`: por nicho e etapa — ligar/desligar, obrigatória, mínimo,
     máximo, opções com preço em centavos. A receita da farmácia **nunca**
     pode ser obrigatória.
   - `usar_layout_sugerido: true` troca também o layout do cardápio.
   - Só ajustar regras/ajustes do **mesmo** nicho dispensa o token.
   - `{"nicho": "generico"}` (sem categorias em outro fluxo) volta a loja ao
     comportamento de sempre e apaga a escolha também no site.
4. Resposta: `estado: "publicado"` só depois de conferir a forma na ficha que
   o site devolve (`publicacao.forma_no_site.nivel = "completa"`). Se o site
   estiver fora: `sincronizacao_pendente` → `POST /stores/{id}/publish`.

> Contrato: versão **1.3.0** (só acréscimos). Os códigos de categoria e de
> produto são sempre os do painel; o envio ao site os traduz para os códigos
> de lá. Quem desenha as etapas para o cliente final é o SiteCreatorFly (ver
> `docs/FORMA-DE-PEDIDO-POR-NICHO.md`).

---

## 6. Implantação

1. **Banco:** a migração `supabase/migrations/20261221120000_integracao_muse.sql`
   vai junto com o merge na `main` (fluxo "Migrações do banco"). Para aplicar à
   mão: colar `docs/APLICAR-NO-SUPABASE-integracao-muse.sql` no SQL Editor do
   Supabase. Ela só cria tabelas novas `integration_*` e recria gatilhos de
   "última alteração" que já existiam; pode rodar duas vezes.
   A migração `20261222120000_adicional_com_imagem.sql` (issue 67) só
   acrescenta a coluna opcional `menu_extras.image_url`; sem ela, pedir
   imagem de adicional falha na gravação, e o resto segue funcionando.
2. **Painel:** merge do PR na `main` → o fluxo "Deploy to Cloudflare Workers"
   publica. Nenhuma variável nova é obrigatória. `FLYCONTROL_PUBLIC_URL`
   (nome antigo, mantido) define o endereço dos links de prévia/convite; sem
   ela, vale o endereço por onde a chamada chegou.
3. **Admin:** emitir a chave (seção 2) e cadastrar no Muse (seção 3).
4. **Teste real:** o Muse chama `GET /ping`. Só então a integração está conectada.

## 7. Reversão

- **Desligar já, sem mexer em código:** Admin → Integrações → Muse → **Suspender**
  (volta com Reativar) ou **Revogar** (definitivo).
- **Tirar a funcionalidade:** reverter o PR na `main` (o deploy tira a rota).
- **Tirar as tabelas:** depois de tirar a rota, rodar
  `docs/REVERTER-NO-SUPABASE-integracao-muse.sql`. Apaga histórico,
  demonstrações e convites da integração; **não** toca em lojas, contas,
  cardápios, pedidos e cobranças.

## 8. Onde está no código

- `src/routes/api/integrations.muse.v1.$.ts` — a porta HTTP.
- `src/lib/integracoes/muse/` — chave, permissões, dinheiro, modelo de
  cardápio, alterações, importação, publicação, demonstração/convite, OpenAPI.
- `src/components/admin/integracoes/MuseIntegracaoAdmin.tsx` e
  `src/routes/_app/admin/integracoes/muse.tsx` — a tela do admin.
- `src/routes/previa.$token.tsx`, `src/routes/convite.$token.tsx` — páginas públicas.
- `src/lib/signup/signup.functions.ts` — o cadastro oficial aceita `conviteToken`.
- Testes: `src/lib/integracoes/muse/muse.cenarios.test.ts` (cenários de ponta a
  ponta em ambiente isolado) e `unidades.test.ts`.
- Capa do cardápio: `capa.ts` (regras de arquivo e conferência), `capa.server.ts`
  (armazém e download) e `capa.cenarios.test.ts`.
- Layout do cardápio: `src/lib/site/layoutDoCard.ts` (valores, validação,
  publicar e conferir — usado pelo painel e pela integração),
  `src/components/store/CardLayoutEditor.tsx` (o editor) e
  `layout.cenarios.test.ts`. No site: `conectfly/src/lib/site/layoutDoCard.ts`.
- Forma de pedido por nicho: `formaDePedido.ts` (planejamento, impacto,
  conferência no site) e `formaDePedido.cenarios.test.ts`; as regras e o motor
  de montagem ficam em `src/lib/site/formaDePedido.ts`.
