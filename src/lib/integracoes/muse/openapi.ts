/**
 * Contrato OpenAPI 3.1 da API do Muse. Servido em
 * GET /api/integrations/muse/v1/openapi.json (sem segredos).
 *
 * Mantido à mão, perto do código, com teste que confere que toda rota do
 * roteador tem o seu `operationId` aqui (ver muse.api.test.ts).
 */
import { MODELO_DE_CARDAPIO } from "./cardapioMuse";
import { NICHOS } from "@/lib/site/formaDePedido";

const erro = {
  type: "object",
  properties: {
    ok: { const: false },
    erro: {
      type: "object",
      properties: { codigo: { type: "string" }, mensagem: { type: "string" }, detalhes: {} },
      required: ["codigo", "mensagem"],
    },
  },
};

const respostasPadrao = {
  "401": {
    description: "Chave ausente, inválida, revogada ou vencida.",
    content: { "application/json": { schema: { $ref: "#/components/schemas/Erro" } } },
  },
  "403": {
    description: "Chave suspensa ou sem a permissão necessária.",
    content: { "application/json": { schema: { $ref: "#/components/schemas/Erro" } } },
  },
  "429": {
    description: "Limite de chamadas por minuto atingido.",
    content: { "application/json": { schema: { $ref: "#/components/schemas/Erro" } } },
  },
};

const idem = { $ref: "#/components/parameters/IdempotencyKey" };
const loja = { $ref: "#/components/parameters/LojaId" };
const demo = {
  name: "demoId",
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
};

const NICHOS_DA_API = NICHOS;

function json(schema: unknown, exemplo?: unknown) {
  return { "application/json": { schema, ...(exemplo ? { example: exemplo } : {}) } };
}

export function OPENAPI_MUSE(baseUrl: string) {
  const servidor = `${baseUrl.replace(/\/+$/, "")}/api/integrations/muse/v1`;
  return {
    openapi: "3.1.0",
    info: {
      title: "FlyDelivery — Integração Muse",
      version: "1.4.0",
      description:
        "API para o agente Muse consultar lojas, preparar demonstrações, convidar lojistas e manter cardápios.\n\n" +
        "- Autenticação: `Authorization: Bearer <FLYDELIVERY_API_KEY>` (nunca na URL).\n" +
        "- Escritas (POST/PATCH) exigem `Idempotency-Key` único por pedido; repetir com o mesmo valor e o mesmo corpo devolve o resultado anterior (cabeçalho `Idempotent-Replayed: true`). Links com token (prévia, convite) só vêm na primeira resposta.\n" +
        '- Dinheiro: todo campo `*_centavos` é inteiro em centavos de real (4990 = R$ 49,90). `preco_texto` aceita o que foi lido no cardápio ("R$ 49,90").\n' +
        "- Estados: `simulacao`, `rascunho`, `aguardando_ativacao`, `salvo_no_painel`, `sincronizacao_pendente`, `enviado_sem_conferencia`, `publicado`, `sem_alteracoes`, `rejeitado`.\n" +
        "- Capa do cardápio (vídeo ou imagem): leia em `capa` (consultarLoja/buscarLojas); envie o arquivo com enviarMidiaDaCapa (ou passe uma URL pública) e aplique com definirHero.\n" +
        "- Layout dos cards do cardápio (produtos por linha, tamanho do card, formato da foto...): leia em `layout` (consultarLoja/buscarLojas) e mude com definirLayout.\n" +
        "- Forma de pedido por nicho (pizzaria, açaí, hamburgueria, japonês, restaurante, pastelaria, doceria, bebidas, mercado, farmácia, cafeteria, genérico): leia em `forma_de_pedido` (consultarLoja), veja os modelos em listarFormasDePedido e troque com definirFormaDePedido (dry_run com o impacto; trocar o nicho exige o token da simulação).\n" +
        "- Imagem: `imagem_url` pode ser alterada em categoria, produto, bebida, combo e adicional (acao=alterar). Borda não tem imagem.\n" +
        "- Publicação: `publicacao.ignorados` lista itens que saíram da fila SEM ir ao site, com o motivo (ex.: arquivado que nunca foi publicado, produto sem categoria). Eles não travam o resto: categorias, imagens, layout e capa seguem para o site. `publicacao.verificacao.nivel = parcial` quando a leitura do site não traz algum campo (ex.: imagem de categoria) — a observação diz qual.",
    },
    servers: [{ url: servidor }],
    security: [{ bearer: [] }],
    components: {
      securitySchemes: {
        bearer: {
          type: "http",
          scheme: "bearer",
          description: "FLYDELIVERY_API_KEY (fdk_live_...)",
        },
      },
      parameters: {
        IdempotencyKey: {
          name: "Idempotency-Key",
          in: "header",
          required: true,
          schema: { type: "string", minLength: 8, maxLength: 200 },
          example: "muse-2026-12-19-pituba-calabresa-01",
        },
        LojaId: {
          name: "lojaId",
          in: "path",
          required: true,
          schema: { type: "string", format: "uuid" },
        },
      },
      schemas: {
        Erro: erro,
        Cardapio: {
          type: "object",
          description:
            "Cardápio estruturado. Todas as listas são opcionais. Campo desconhecido é erro.",
          properties: {
            tamanhos: {
              type: "array",
              items: {
                type: "object",
                required: ["nome"],
                properties: {
                  ref: { type: "string" },
                  nome: { type: "string" },
                  preco_centavos: { type: "integer", minimum: 0 },
                  preco_texto: { type: "string" },
                  fatias: { type: "integer" },
                  max_sabores: { type: "integer" },
                  ordem: { type: "integer" },
                },
              },
            },
            categorias: {
              type: "array",
              items: {
                type: "object",
                required: ["nome"],
                properties: {
                  ref: { type: "string" },
                  nome: { type: "string" },
                  descricao: { type: "string" },
                  imagem_url: { type: "string", format: "uri" },
                  pizza: { type: "boolean" },
                  ordem: { type: "integer" },
                  itens: { type: "array", items: { $ref: "#/components/schemas/Item" } },
                },
              },
            },
            bebidas: { type: "array", items: { $ref: "#/components/schemas/Item" } },
            bordas: { type: "array", items: { $ref: "#/components/schemas/Item" } },
            adicionais: { type: "array", items: { $ref: "#/components/schemas/Item" } },
          },
          example: MODELO_DE_CARDAPIO,
        },
        Item: {
          type: "object",
          required: ["nome"],
          properties: {
            ref: {
              type: "string",
              pattern: "^[a-z0-9][a-z0-9._-]{0,79}$",
              description:
                "Identificador estável dado pelo Muse; usado para atualizar sem duplicar.",
            },
            nome: { type: "string" },
            descricao: { type: "string" },
            preco_centavos: {
              type: ["integer", "null"],
              minimum: 0,
              description: "Centavos inteiros.",
            },
            preco_texto: {
              type: "string",
              description: 'Preço como lido ("R$ 49,90"). Ambíguo ou ilegível = erro.',
            },
            preco_ilegivel: {
              type: "boolean",
              description:
                "true quando o preço não pôde ser lido: o item volta como erro, nunca com preço zero.",
            },
            precos_por_tamanho_centavos: {
              type: "object",
              additionalProperties: { type: "integer" },
            },
            ingredientes: { type: "array", items: { type: "string" } },
            imagem_url: { type: "string", format: "uri", description: "Somente https://" },
            disponivel: { type: "boolean" },
            ordem: { type: "integer" },
          },
        },
        Alteracao: {
          type: "object",
          required: ["acao"],
          properties: {
            acao: { enum: ["alterar_preco", "pausar", "reativar", "arquivar", "alterar", "criar"] },
            alvo: {
              type: "object",
              properties: {
                id: { type: "string" },
                ref: { type: "string" },
                nome: { type: "string" },
                tipo: {
                  enum: [
                    "categoria",
                    "produto",
                    "bebida",
                    "borda",
                    "adicional",
                    "tamanho",
                    "combo",
                  ],
                },
                categoria: { type: "string" },
              },
            },
            tamanho: { type: "string", description: 'Para preço por tamanho (ex.: "Grande").' },
            preco_centavos: { type: "integer" },
            preco_texto: { type: "string" },
            campos: {
              type: "object",
              description:
                "Para acao=alterar: nome, descricao, imagem_url, ingredientes, ordem. imagem_url vale para categoria, produto, bebida, combo e adicional (adicional aceita imagem_url; borda não). Em adicional, imagem_url também é aceito em acao=criar.",
            },
            versao_esperada: {
              type: "string",
              description:
                "versao lida em consultarCardapio; se mudou, o item volta como conflito.",
            },
            tipo: {
              enum: ["produto", "bebida", "borda", "adicional"],
              description: "Para acao=criar.",
            },
            categoria: { type: "object", description: "Alvo da categoria (acao=criar produto)." },
            item: { $ref: "#/components/schemas/Item" },
          },
        },
        Capa: {
          type: "object",
          description:
            "Capa do cardápio (hero): o mesmo da aba Capa do painel. Leitura em consultarLoja/buscarLojas (campo `capa`).",
          properties: {
            tipo: { enum: ["video", "imagem", "nenhum"] },
            video_url: {
              type: ["string", "null"],
              description: "Endereço público do vídeo (o mesmo que o cliente recebe).",
            },
            imagem_url: {
              type: ["string", "null"],
              description:
                "Imagem da capa. Com vídeo, é a imagem mostrada enquanto o vídeo carrega.",
            },
            observacao_imagem: { type: ["string", "null"] },
            programacao_ativa: {
              type: "boolean",
              description:
                "A loja programou capas por horário; esta é a capa PADRÃO (fora desses horários).",
            },
            versao: {
              type: ["string", "null"],
              description: "Use em versao_esperada de definirHero.",
            },
          },
        },
        FormaDePedido: {
          type: "object",
          description:
            'Tipo de estabelecimento e forma de pedido: o mesmo de Minha Loja → Comportamento. Loja que nunca escolheu: nicho "generico" e escolhido=false (cardápio como sempre foi).',
          properties: {
            nicho: { enum: [...NICHOS_DA_API] },
            nome: { type: "string" },
            escolhido: { type: "boolean" },
            aplicado_em: { type: ["string", "null"], format: "date-time" },
            origem: { enum: ["painel", "integracao", null] },
            categorias: {
              type: "object",
              additionalProperties: { enum: [...NICHOS_DA_API] },
              description:
                "id da categoria → fluxo. Categoria fora da lista (inclusive criada depois) usa o fluxo genérico. Produto nunca some.",
            },
            regras: {
              type: "object",
              properties: {
                max_fracoes: { type: "integer", minimum: 1, maximum: 4 },
                regra_preco_sabores: { enum: ["maior_preco", "media_ponderada"] },
                peso_minimo_g: { type: "integer" },
                peso_maximo_g: { type: "integer" },
                peso_passo_g: { type: "integer" },
                produtos_por_peso: { type: "array", items: { type: "string" } },
                lista_rapida: { type: "boolean" },
              },
            },
            ajustes: {
              type: "object",
              description:
                "Por nicho e por etapa: ativa, obrigatoria, min, max (null = sem limite), opcoes [{nome, precoCentavos}], maxCaracteres, antecedenciaHoras.",
            },
            versao: { type: ["string", "null"], description: "Use em versao_esperada." },
          },
        },
        ValoresDoLayout: {
          type: "object",
          additionalProperties: false,
          description:
            "Os mesmos campos do editor Minha Loja → Comportamento → Layout do Cardápio. Ao escrever, mande só o que quer mudar.",
          properties: {
            colunas_celular: { enum: [1, 2, 3, 4], description: "Produtos por linha no celular." },
            colunas_computador: {
              enum: [2, 3, 4, 5, 6],
              description: "Produtos por linha no computador (diminui sozinho em telas menores).",
            },
            densidade: {
              enum: ["compacto", "normal", "amplo"],
              description: "Amplo: nome sempre inteiro.",
            },
            formato_foto: {
              enum: ["quadrada", "retrato", "paisagem"],
              description: "1:1, 4:5 ou 16:9; recorta, não deforma.",
            },
            linhas_nome: {
              enum: [1, 2],
              description: "Reticências só no fim; nunca parte palavra.",
            },
            mostrar_descricao: { type: "boolean" },
            destacar_preco: { type: "boolean" },
            mostrar_indisponivel: {
              type: "boolean",
              description:
                "Mostra produtos com a chave desligada, apagados e com o selo Indisponível.",
            },
            categorias: {
              enum: ["grade", "lista"],
              description: "Lista = faixa que desliza para o lado.",
            },
            imagem_categoria: { type: "boolean" },
          },
        },
        Layout: {
          type: "object",
          description:
            "Layout dos cards no cardápio online (campo `layout` de consultarLoja/buscarLojas).",
          properties: {
            configurado: {
              type: "boolean",
              description: "false = a loja usa o layout padrão (valores mostra o padrão).",
            },
            valores: { $ref: "#/components/schemas/ValoresDoLayout" },
            rascunho_no_painel: {
              type: "boolean",
              description:
                "O lojista tem um rascunho não publicado no editor. definirLayout o substitui.",
            },
            publicacao: { enum: ["publicado", "pendente", null] },
            versao: {
              type: ["string", "null"],
              description: "Use em versao_esperada de definirLayout.",
            },
          },
        },
        MidiaDaCapa: {
          type: "object",
          description: "Exatamente um dos dois.",
          properties: {
            midia_id: {
              type: "string",
              description: "Devolvido por enviarMidiaDaCapa (vale só para a mesma loja).",
              example: "muse-3f2a9c0e1b7d4a6f8e2c1d0b9a8f7e6d.mp4",
            },
            url: {
              type: "string",
              format: "uri",
              description:
                "Endereço https público do arquivo. O FlyDelivery baixa, confere e guarda no armazém do painel.",
            },
          },
        },
        DadosDaLoja: {
          type: "object",
          properties: {
            nome: { type: "string" },
            tipo_negocio: { type: "string" },
            descricao: { type: "string" },
            telefone: { type: "string" },
            cidade: { type: "string" },
            endereco: { type: "string" },
            logo_url: { type: "string" },
            capa_url: {
              type: "string",
              description:
                "Imagem da capa (compatibilidade). Para vídeo e estado completo use definirHero e o campo `capa`.",
            },
            cor_primaria: { type: "string", example: "#C0392B" },
            cor_secundaria: { type: "string" },
            horarios: { type: "object" },
            entrega_ativa: { type: "boolean" },
            retirada_ativa: { type: "boolean" },
            pedido_minimo_centavos: { type: "integer" },
          },
        },
      },
    },
    paths: {
      "/ping": {
        get: {
          operationId: "testarConexao",
          summary: "Testa a chave e mostra permissões. Não altera nada.",
          responses: {
            "200": {
              description: "Conectado.",
              content: json(
                { type: "object" },
                {
                  ok: true,
                  mensagem: "Conexão com o FlyDelivery funcionando. Nenhum dado foi alterado.",
                  chave: { identificador: "a1b2c3d4e5f6", nome: "Muse" },
                  permissoes: [{ escopo: "menu:read", descricao: "Ler cardápios" }],
                  lojas: { todas: false, quantidade: 3 },
                },
              ),
            },
            ...respostasPadrao,
          },
        },
      },
      "/modelo-cardapio": {
        get: {
          operationId: "obterModeloDeCardapio",
          summary: "Modelo JSON válido de cardápio.",
          responses: {
            "200": { description: "Modelo.", content: json({ type: "object" }) },
            ...respostasPadrao,
          },
        },
      },
      "/stores": {
        get: {
          operationId: "buscarLojas",
          summary:
            "Localiza lojas autorizadas por nome, link do cardápio, slug ou id. Mais de uma = ambiguo: true.",
          parameters: ["busca", "link", "slug", "id"].map((n) => ({
            name: n,
            in: "query",
            required: false,
            schema: { type: "string" },
          })),
          responses: {
            "200": {
              description: "Lojas.",
              content: json(
                { type: "object" },
                {
                  ok: true,
                  ambiguo: true,
                  mensagem: "Mais de uma loja encontrada. Confirme qual antes de alterar.",
                  lojas: [
                    {
                      id: "6f1c…",
                      nome: "Pizzaria Horizonte — Pituba",
                      link_do_cardapio: "https://cardapio.flydelivery.app/horizonte-pituba",
                    },
                    { id: "9a2d…", nome: "Pizzaria Horizonte — Pituba Ville" },
                  ],
                },
              ),
            },
            ...respostasPadrao,
          },
        },
      },
      "/stores/{lojaId}": {
        get: {
          operationId: "consultarLoja",
          summary:
            "Dados da loja, incluindo a capa do cardápio (campo `capa`: vídeo/imagem/nenhum).",
          parameters: [loja],
          responses: {
            "200": {
              description: "Loja.",
              content: json(
                {
                  type: "object",
                  properties: {
                    ok: { const: true },
                    loja: {
                      type: "object",
                      properties: {
                        capa: { $ref: "#/components/schemas/Capa" },
                        layout: { $ref: "#/components/schemas/Layout" },
                        forma_de_pedido: { $ref: "#/components/schemas/FormaDePedido" },
                      },
                    },
                  },
                },
                {
                  ok: true,
                  loja: {
                    id: "6f1c…",
                    nome: "Pizzaria Horizonte — Pituba",
                    link_do_cardapio: "https://cardapio.flydelivery.app/horizonte-pituba",
                    capa: {
                      tipo: "video",
                      video_url: "https://flycontrol.conectfly.com.br/api/public/midia/…",
                      imagem_url: "https://flycontrol.conectfly.com.br/api/public/midia/…",
                      programacao_ativa: false,
                      versao: "2026-12-19T18:05:00.000Z",
                    },
                    versao: "2026-12-19T18:05:00.000Z",
                  },
                },
              ),
            },
            "404": { description: "Não encontrada ou sem acesso." },
            ...respostasPadrao,
          },
        },
        patch: {
          operationId: "editarLoja",
          summary:
            "Edita o perfil comercial (sem finanças, dono ou senha). dry_run mostra as diferenças.",
          parameters: [loja, idem],
          requestBody: {
            required: true,
            content: json(
              {
                type: "object",
                properties: {
                  loja: { $ref: "#/components/schemas/DadosDaLoja" },
                  versao_esperada: { type: "string" },
                  dry_run: { type: "boolean" },
                  publicar: { type: "boolean", default: true },
                },
              },
              { loja: { telefone: "71999990000", horarios: { seg: "18:00-23:00" } } },
            ),
          },
          responses: {
            "200": { description: "Resultado.", content: json({ type: "object" }) },
            "409": { description: "Conflito de versão." },
            "422": { description: "Dados inválidos." },
            ...respostasPadrao,
          },
        },
      },
      "/stores/{lojaId}/hero/media": {
        post: {
          operationId: "enviarMidiaDaCapa",
          summary:
            "Envia o arquivo da capa (vídeo ou imagem) e devolve um midia_id. NÃO muda a capa: depois chame definirHero.",
          description:
            "Corpo = o arquivo cru (não JSON). Content-Type: video/mp4, video/webm, image/jpeg, image/png ou image/webp. " +
            "Limites: vídeo até 25 MB e até 60 s (duração conferida em MP4); imagem até 10 MB. O formato real é conferido pelo conteúdo. " +
            "Mesmo arquivo enviado de novo devolve o mesmo midia_id, sem cópia. Permissão: Editar perfil comercial (stores:write).",
          parameters: [loja, idem],
          requestBody: {
            required: true,
            content: {
              "video/mp4": { schema: { type: "string", format: "binary" } },
              "video/webm": { schema: { type: "string", format: "binary" } },
              "image/jpeg": { schema: { type: "string", format: "binary" } },
              "image/png": { schema: { type: "string", format: "binary" } },
              "image/webp": { schema: { type: "string", format: "binary" } },
            },
          },
          responses: {
            "201": {
              description: "Arquivo guardado para esta loja.",
              content: json(
                { type: "object" },
                {
                  ok: true,
                  estado: "arquivo_guardado",
                  midia: {
                    midia_id: "muse-3f2a9c0e1b7d4a6f8e2c1d0b9a8f7e6d.mp4",
                    tipo: "video",
                    tipo_conteudo: "video/mp4",
                    bytes: 4194304,
                    duracao_segundos: 12.5,
                    duracao_conferida: true,
                    ja_existia: false,
                  },
                  operacao_id: "b0c1…",
                },
              ),
            },
            "413": { description: "Arquivo acima de 25 MB." },
            "415": { description: "Content-Type não aceito." },
            "422": {
              description: "Formato real, tamanho ou duração fora das regras. Nada gravado.",
            },
            ...respostasPadrao,
          },
        },
      },
      "/stores/{lojaId}/hero": {
        patch: {
          operationId: "definirHero",
          summary:
            "Define, troca ou remove a capa do cardápio (vídeo ou imagem). dry_run mostra antes/depois sem gravar.",
          description:
            "Grava nos mesmos campos da aba Capa do painel e publica pela mesma sincronização da ficha da loja. " +
            "Permissões: Editar perfil comercial (stores:write); publicar no cardápio online exige também Publicar (menu:publish). " +
            "Todos os arquivos são conferidos antes de gravar; com qualquer erro nada é gravado. " +
            "No site o vídeo toca em repetição, sem som e dentro da página, com a imagem da capa aparecendo enquanto carrega. " +
            "Estados: simulacao, sem_alteracoes, salvo_no_painel, aguardando_ativacao, sincronizacao_pendente (retome com POST /stores/{id}/publish), enviado_sem_conferencia, publicado (conferido na ficha devolvida pelo site).",
          parameters: [loja, idem],
          requestBody: {
            required: true,
            content: json(
              {
                type: "object",
                required: ["tipo"],
                additionalProperties: false,
                properties: {
                  tipo: { enum: ["video", "imagem", "nenhum"] },
                  video: {
                    $ref: "#/components/schemas/MidiaDaCapa",
                    description: 'Só com tipo "video". Pode ser omitido para manter o vídeo atual.',
                  },
                  imagem: {
                    oneOf: [{ $ref: "#/components/schemas/MidiaDaCapa" }, { type: "null" }],
                    description:
                      'Com tipo "imagem": a capa. Com tipo "video": a imagem mostrada enquanto o vídeo carrega (null remove). Omitido = mantém.',
                  },
                  versao_esperada: {
                    type: "string",
                    description: "capa.versao lida antes; se a loja mudou, 409 sem gravar.",
                  },
                  dry_run: { type: "boolean" },
                  publicar: { type: "boolean", default: true },
                },
              },
              {
                tipo: "video",
                video: { midia_id: "muse-3f2a9c0e1b7d4a6f8e2c1d0b9a8f7e6d.mp4" },
                imagem: { url: "https://exemplo.com.br/capa-horizonte.jpg" },
                versao_esperada: "2026-12-19T18:00:00.000Z",
                dry_run: true,
              },
            ),
          },
          responses: {
            "200": {
              description: "Resultado.",
              content: json(
                { type: "object" },
                {
                  ok: true,
                  estado: "publicado",
                  explicacao: "Gravado no painel e conferido no cardápio online.",
                  diferencas: [
                    { campo: "hero_media_type", antes: "image", depois: "video" },
                    {
                      campo: "hero_video_url",
                      antes: null,
                      depois:
                        "https://flycontrol.conectfly.com.br/api/public/midia/…/hero/…/muse-3f2a….mp4?token=…",
                    },
                  ],
                  avisos: [],
                  capa: {
                    tipo: "video",
                    video_url: "https://flycontrol.conectfly.com.br/api/public/midia/…",
                    imagem_url: "https://flycontrol.conectfly.com.br/api/public/midia/…",
                    programacao_ativa: false,
                    versao: "2026-12-19T18:05:00.000Z",
                  },
                  publicacao: {
                    site: "online",
                    enviados: 1,
                    pendentes: 0,
                    falhas: [],
                    capa_no_site: { nivel: "completa", divergencias: [] },
                  },
                  operacao_id: "c2d3…",
                },
              ),
            },
            "409": { description: "Conflito de versão: nada sobrescrito." },
            "422": { description: "Campos inválidos (detalhes por campo). Nada gravado." },
            ...respostasPadrao,
          },
        },
      },
      "/order-flow/models": {
        get: {
          operationId: "listarFormasDePedido",
          summary:
            "Os 12 modelos de forma de pedido (nichos), com as etapas típicas de cada um. Não altera nada.",
          description: "Permissão: Ler lojas (stores:read).",
          responses: {
            "200": {
              description: "Modelos.",
              content: json(
                { type: "object" },
                {
                  ok: true,
                  modelos: [
                    {
                      nicho: "acai",
                      nome: "Açaí / Sorveteria / Gelateria",
                      como_o_cliente_pede:
                        "O cliente escolhe o copo, a base e monta com os acompanhamentos incluídos, adicionais pagos e caldas.",
                      etapas: [
                        { id: "tamanho", tipo: "tamanho", obrigatoria: true, min: 1, max: 1 },
                        {
                          id: "acompanhamentos",
                          tipo: "escolha",
                          obrigatoria: false,
                          min: 0,
                          max: 3,
                        },
                      ],
                    },
                  ],
                },
              ),
            },
            ...respostasPadrao,
          },
        },
      },
      "/stores/{lojaId}/order-flow": {
        patch: {
          operationId: "definirFormaDePedido",
          summary:
            "Escolhe o nicho (forma de pedido) da loja, mapeia as categorias e ajusta as regras. dry_run mostra o impacto sem gravar.",
          description:
            "Grava o mesmo que Minha Loja → Comportamento → Tipo de estabelecimento e forma de pedido, e publica pela mesma ficha da loja. " +
            "Permissões: Editar perfil comercial (stores:write); publicar no cardápio online exige também Publicar (menu:publish). " +
            "Tudo é conferido antes de gravar; com qualquer erro nada é gravado (422 por campo). " +
            "TROCAR O NICHO (ou o fluxo de uma categoria) exige consentimento: faça antes a simulação (dry_run: true), mostre o impacto ao lojista e reenvie o MESMO pedido, sem dry_run, com `confirmacao` = o token devolvido (vale 30 min, enquanto a loja não mudar). Só ajustar regras do mesmo nicho dispensa o token. " +
            'nicho "generico" sem categorias em outro fluxo volta a loja ao comportamento de sempre (apaga a escolha). Nenhum produto é apagado, escondido ou tem preço alterado. ' +
            "Estados: simulacao, sem_alteracoes, salvo_no_painel, aguardando_ativacao, sincronizacao_pendente (retome com POST /stores/{id}/publish), enviado_sem_conferencia, publicado (conferido na ficha devolvida pelo site).",
          parameters: [loja, idem],
          requestBody: {
            required: true,
            content: json(
              {
                type: "object",
                required: ["nicho"],
                additionalProperties: false,
                properties: {
                  nicho: { enum: [...NICHOS_DA_API] },
                  categorias: {
                    type: "object",
                    additionalProperties: { enum: [...NICHOS_DA_API] },
                    description:
                      "Troca a sugestão automática: { id da categoria: nicho }. Ids de consultarCardapio. Omitido = sugestão pelo nome da categoria.",
                  },
                  ajustes: {
                    type: "object",
                    description: "Substitui os ajustes por etapa. Omitido = mantém os atuais.",
                  },
                  regras: {
                    type: "object",
                    description:
                      "Substitui as regras (frações, preço dos sabores, peso). Omitido = mantém.",
                  },
                  usar_layout_sugerido: {
                    type: "boolean",
                    description:
                      "Troca também o layout do cardápio pelo do nicho. Padrão: não troca.",
                  },
                  versao_esperada: {
                    type: "string",
                    description:
                      "forma_de_pedido.versao lida antes; se a loja mudou, 409 sem gravar.",
                  },
                  dry_run: { type: "boolean" },
                  confirmacao: {
                    type: "string",
                    description:
                      "Token devolvido pelo dry_run. Obrigatório para trocar o nicho/categorias.",
                  },
                  publicar: { type: "boolean", default: true },
                },
              },
              { nicho: "pizzaria", versao_esperada: "2026-12-19T18:00:00.000Z", dry_run: true },
            ),
          },
          responses: {
            "200": {
              description: "Simulação ou resultado.",
              content: json(
                { type: "object" },
                {
                  ok: true,
                  estado: "simulacao",
                  diferencas: [
                    { campo: "site_settings.order_flow.nicho", antes: null, depois: "pizzaria" },
                  ],
                  impacto: {
                    nicho_antes: "generico",
                    nicho_depois: "pizzaria",
                    categorias: [
                      {
                        categoria_id: "c1…",
                        nome: "Pizzas Salgadas",
                        produtos: 18,
                        fluxo_antes: "generico",
                        fluxo_depois: "pizzaria",
                        motivo: "O nome combina com Pizzaria / Esfiharia.",
                      },
                    ],
                    produtos_com_fluxo_proprio: 18,
                    produtos_no_generico: 9,
                    produtos_removidos: 0,
                    explicacoes: ["Nenhum produto é apagado, escondido ou tem o preço alterado."],
                  },
                  avisos: [],
                  confirmacao: { token: "…", expira_em_minutos: 30 },
                },
              ),
            },
            "409": {
              description:
                "Conflito de versão, ou `confirmacao_necessaria` (troca de nicho sem o token da simulação). Nada gravado.",
            },
            "422": { description: "Campos inválidos (detalhes por campo). Nada gravado." },
            ...respostasPadrao,
          },
        },
      },
      "/stores/{lojaId}/layout": {
        patch: {
          operationId: "definirLayout",
          summary:
            "Muda o layout dos cards do cardápio online (produtos por linha, tamanho, foto, o que mostrar). dry_run mostra antes/depois sem gravar.",
          description:
            "Grava no mesmo lugar que o editor Layout do Cardápio do painel e publica pela sincronização da ficha da loja. " +
            "Permissões: Editar perfil comercial (stores:write); publicar exige também Publicar (menu:publish). " +
            "Campos omitidos ficam como estão; `layout: null` volta ao padrão. Qualquer valor inválido recusa o pedido inteiro (422, nada gravado). " +
            "Só diz `publicado` depois de conferir o layout na ficha devolvida pelo site. Um rascunho não publicado do lojista é substituído.",
          parameters: [loja, idem],
          requestBody: {
            required: true,
            content: json(
              {
                type: "object",
                required: ["layout"],
                additionalProperties: false,
                properties: {
                  layout: {
                    oneOf: [{ $ref: "#/components/schemas/ValoresDoLayout" }, { type: "null" }],
                  },
                  versao_esperada: {
                    type: "string",
                    description: "layout.versao lida antes; se a loja mudou, 409 sem gravar.",
                  },
                  dry_run: { type: "boolean" },
                  publicar: { type: "boolean", default: true },
                },
              },
              {
                layout: { colunas_celular: 2, densidade: "amplo", formato_foto: "quadrada" },
                versao_esperada: "2026-12-19T18:00:00.000Z",
                dry_run: true,
              },
            ),
          },
          responses: {
            "200": {
              description: "Resultado (simulação ou gravação).",
              content: json(
                { type: "object" },
                {
                  ok: true,
                  estado: "publicado",
                  explicacao: "Gravado no painel e conferido no cardápio online.",
                  diferencas: [
                    { campo: "colunas_celular", antes: 1, depois: 2 },
                    { campo: "densidade", antes: "normal", depois: "amplo" },
                  ],
                  avisos: [],
                  layout: {
                    configurado: true,
                    valores: {
                      colunas_celular: 2,
                      colunas_computador: 3,
                      densidade: "amplo",
                      formato_foto: "quadrada",
                      linhas_nome: 2,
                      mostrar_descricao: true,
                      destacar_preco: true,
                      mostrar_indisponivel: false,
                      categorias: "grade",
                      imagem_categoria: true,
                    },
                    rascunho_no_painel: false,
                    publicacao: "publicado",
                    versao: "2026-12-19T18:05:00.000Z",
                  },
                  publicacao: {
                    site: "ok",
                    enviados: 1,
                    pendentes: 0,
                    falhas: [],
                    layout_no_site: { nivel: "completa", divergencias: [] },
                  },
                  operacao_id: "c2d3…",
                },
              ),
            },
            "409": { description: "Conflito de versão: nada sobrescrito." },
            "422": {
              description:
                "Valores inválidos (detalhes por campo, ex.: layout.colunas_celular). Nada gravado.",
            },
            ...respostasPadrao,
          },
        },
      },
      "/stores/{lojaId}/catalog": {
        get: {
          operationId: "consultarCardapio",
          parameters: [loja],
          responses: {
            "200": {
              description: "Cardápio com ids, refs, preços em centavos e versão.",
              content: json({ type: "object" }),
            },
            ...respostasPadrao,
          },
        },
      },
      "/stores/{lojaId}/catalog/changes": {
        post: {
          operationId: "alterarCardapio",
          summary:
            "Altera itens. dry_run=true simula sem gravar. Pedido com erro/ambíguo bloqueia o lote (salvo aplicar_parcial).",
          parameters: [loja, idem],
          requestBody: {
            required: true,
            content: json(
              {
                type: "object",
                required: ["alteracoes"],
                properties: {
                  alteracoes: { type: "array", items: { $ref: "#/components/schemas/Alteracao" } },
                  dry_run: { type: "boolean" },
                  aplicar_parcial: { type: "boolean" },
                  publicar: { type: "boolean", default: true },
                  confirmacao: { type: "string" },
                },
              },
              {
                alteracoes: [
                  {
                    acao: "alterar_preco",
                    alvo: { nome: "Calabresa", tipo: "produto" },
                    tamanho: "Grande",
                    preco_centavos: 4990,
                  },
                  { acao: "pausar", alvo: { nome: "Coca-Cola 2 L", tipo: "bebida" } },
                ],
              },
            ),
          },
          responses: {
            "200": {
              description: "Simulação ou resultado.",
              content: json(
                { type: "object" },
                {
                  ok: true,
                  estado: "publicado",
                  gravou: true,
                  resultados: [
                    {
                      indice: 0,
                      acao: "alterar_preco",
                      status: "ok",
                      alvo: { nome: "Calabresa", tipo: "produto" },
                      diferencas: [
                        { campo: "preco_centavos[Grande]", antes: "R$ 54,90", depois: "R$ 49,90" },
                      ],
                    },
                    {
                      indice: 1,
                      acao: "pausar",
                      status: "ok",
                      alvo: { nome: "Coca-Cola 2 L", tipo: "bebida" },
                      diferencas: [{ campo: "disponivel", antes: true, depois: false }],
                    },
                  ],
                  operacao_id: "…",
                },
              ),
            },
            "409": { description: "Confirmação necessária (remoção em massa)." },
            "422": { description: "Pedidos com erro; nada gravado." },
            ...respostasPadrao,
          },
        },
      },
      "/stores/{lojaId}/catalog/import": {
        post: {
          operationId: "importarCardapio",
          summary:
            "Importa em lote: cria o que não existe e atualiza por ref/nome. modo=substituir arquiva o que não veio e exige confirmação obtida em dry_run.",
          parameters: [loja, idem],
          requestBody: {
            required: true,
            content: json({
              type: "object",
              required: ["cardapio"],
              properties: {
                cardapio: { $ref: "#/components/schemas/Cardapio" },
                modo: { enum: ["mesclar", "substituir"] },
                dry_run: { type: "boolean" },
                aplicar_parcial: { type: "boolean" },
                publicar: { type: "boolean" },
                confirmacao: { type: "string" },
              },
            }),
          },
          responses: {
            "200": { description: "Resultado por item.", content: json({ type: "object" }) },
            "409": { description: "Confirmação necessária." },
            "422": { description: "Erros por item; nada gravado." },
            ...respostasPadrao,
          },
        },
      },
      "/stores/{lojaId}/publish": {
        post: {
          operationId: "publicarCardapio",
          summary:
            "Envia ao cardápio online o que está pendente (retomada segura) e confere no site.",
          parameters: [loja, idem],
          responses: {
            "200": { description: "Estado da publicação.", content: json({ type: "object" }) },
            ...respostasPadrao,
          },
        },
      },
      "/stores/{lojaId}/sync": {
        get: {
          operationId: "consultarSincronizacao",
          parameters: [loja],
          responses: {
            "200": { description: "Pendências com o site.", content: json({ type: "object" }) },
            ...respostasPadrao,
          },
        },
      },
      "/demos": {
        post: {
          operationId: "criarDemonstracao",
          summary:
            "Cria demonstração privada para prospect (sem loja ativa, sem cobrança, sem pedidos) e devolve link de prévia.",
          parameters: [idem],
          requestBody: {
            required: true,
            content: json(
              {
                type: "object",
                required: ["loja", "cardapio"],
                properties: {
                  ref: { type: "string" },
                  loja: { $ref: "#/components/schemas/DadosDaLoja" },
                  cardapio: { $ref: "#/components/schemas/Cardapio" },
                  previa_dias: { type: "integer", minimum: 1, maximum: 30 },
                  aplicar_parcial: { type: "boolean" },
                },
              },
              {
                ref: "pizzaria-horizonte",
                loja: { nome: "Pizzaria Horizonte", tipo_negocio: "pizzeria", cidade: "Salvador" },
                cardapio: MODELO_DE_CARDAPIO,
              },
            ),
          },
          responses: {
            "201": {
              description: "Demonstração criada.",
              content: json(
                { type: "object" },
                {
                  ok: true,
                  estado: "rascunho",
                  demonstracao: { id: "…" },
                  previa: { url: `${baseUrl}/previa/<token>`, expira_em: "2026-12-26T12:00:00Z" },
                },
              ),
            },
            "409": { description: "ref já usada." },
            "422": { description: "Erros por item." },
            ...respostasPadrao,
          },
        },
      },
      "/demos/{demoId}": {
        get: {
          operationId: "consultarDemonstracao",
          parameters: [demo],
          responses: {
            "200": {
              description: "Estado, convite, loja criada e pendências.",
              content: json({ type: "object" }),
            },
            ...respostasPadrao,
          },
        },
        patch: {
          operationId: "atualizarDemonstracao",
          parameters: [demo, idem],
          requestBody: {
            required: true,
            content: json({
              type: "object",
              properties: {
                loja: { $ref: "#/components/schemas/DadosDaLoja" },
                cardapio: { $ref: "#/components/schemas/Cardapio" },
                versao_esperada: { type: "integer" },
              },
            }),
          },
          responses: { "200": { description: "Atualizada." }, ...respostasPadrao },
        },
      },
      "/demos/{demoId}/preview": {
        post: {
          operationId: "renovarPrevia",
          parameters: [demo, idem],
          responses: {
            "200": { description: "Novo link (o anterior para de funcionar)." },
            ...respostasPadrao,
          },
        },
      },
      "/demos/{demoId}/invite": {
        post: {
          operationId: "convidarLojista",
          summary:
            "Gera convite seguro: o responsável define a senha, escolhe o plano e aceita os termos no cadastro oficial. O cardápio é aproveitado.",
          parameters: [demo, idem],
          requestBody: {
            required: true,
            content: json(
              {
                type: "object",
                required: ["email"],
                properties: {
                  email: { type: "string", format: "email" },
                  nome: { type: "string" },
                  whatsapp: { type: "string" },
                },
              },
              {
                email: "responsavel@exemplo.com.br",
                nome: "Fulano de Tal",
                whatsapp: "71999990000",
              },
            ),
          },
          responses: {
            "201": {
              description: "Convite.",
              content: json(
                { type: "object" },
                {
                  ok: true,
                  estado: "aguardando_ativacao",
                  convite: { url: `${baseUrl}/convite/<token>`, expira_em: "…" },
                },
              ),
            },
            ...respostasPadrao,
          },
        },
      },
      "/demos/{demoId}/resume": {
        post: {
          operationId: "retomarDemonstracao",
          summary:
            "Regrava na loja criada o que faltou do cardápio da demonstração (sem duplicar).",
          parameters: [demo, idem],
          responses: {
            "200": { description: "Resultado." },
            "409": { description: "Cadastro ainda não concluído." },
            ...respostasPadrao,
          },
        },
      },
      "/operations/{operacaoId}": {
        get: {
          operationId: "consultarOperacao",
          parameters: [
            {
              name: "operacaoId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          responses: {
            "200": { description: "Andamento e resposta guardada." },
            "404": { description: "Não encontrada para esta chave." },
            ...respostasPadrao,
          },
        },
      },
    },
  };
}
