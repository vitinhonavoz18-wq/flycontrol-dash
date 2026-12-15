import { useState, useEffect, useMemo, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { outraLinhaPrecisaDoItem } from "@/lib/menu/itemCompartilhado";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent } from "@/components/ui/card";
import {
  Plus,
  Pencil,
  Trash2,
  Image as ImageIcon,
  Loader2,
  ChevronDown,
  ChevronRight,
  Search,
} from "lucide-react";
import { syncToExternal } from "@/utils/menuSync";
import { lerPrecoPromocional } from "@/lib/flydelivery/vitrine";
import { ImageUpload } from "@/components/ui/image-upload";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { VocabularioDoCardapio } from "@/lib/menu/vocabulario";

interface ProductListProps {
  pizzeriaId: string;
  categories: any[];
  type: string;
  title: string;
  pizzeriaSlug?: string;
  pizzeriaApiKey?: string;
  syncEndpoint?: string;
  onRefresh?: () => void;
  vocabulario: VocabularioDoCardapio;
}

export function ProductList({
  pizzeriaId,
  categories,
  type,
  title,
  pizzeriaSlug,
  pizzeriaApiKey,
  syncEndpoint,
  onRefresh,
  vocabulario,
}: ProductListProps) {
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<any>(null);
  const [saving, setSaving] = useState(false);

  // Form states
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  // Preço promocional que vale SÓ no FlyDelivery. Não vai para o site de
  // pedidos nem para o balcão — ver `lib/flydelivery/vitrine.ts`.
  const [promoPrice, setPromoPrice] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [productType, setProductType] = useState(type);
  // Vazio = sem limite. Guardado como texto porque o campo precisa aceitar
  // "apagar tudo" sem virar 0 (0 travaria o cliente em nenhum adicional).
  const [maxExtras, setMaxExtras] = useState("");

  useEffect(() => {
    loadProducts();
  }, [pizzeriaId, type]);

  async function loadProducts() {
    setLoading(true);
    let query = supabase
      .from("menu_products")
      .select("*, menu_categories(name)")
      .eq("pizzeria_id", pizzeriaId);

    if (type === "beverage") {
      query = query.eq("product_type", "beverage");
    } else {
      query = query.neq("product_type", "beverage");
    }

    const { data, error } = await query.order("created_at", { ascending: false });

    if (error) {
      toast.error("Erro ao carregar produtos: " + error.message);
    } else {
      setProducts(data || []);
      abrirProdutoDoEndereco(data || []);
    }
    setLoading(false);
  }

  // "Editar produto" da aba Produtos em Vitrine chega aqui com
  // `?produto=<id>`: abre direto a edição daquele item, sem o lojista ter de
  // procurar no cardápio. Só uma vez por visita — fechar e reabrir a lista
  // não pode ficar reabrindo o mesmo produto.
  const produtoDoEnderecoAberto = useRef(false);
  function abrirProdutoDoEndereco(lista: any[]) {
    if (produtoDoEnderecoAberto.current || typeof window === "undefined") return;
    const alvo = new URLSearchParams(window.location.search).get("produto");
    const prod = alvo ? lista.find((p) => p.id === alvo) : null;
    if (prod) {
      produtoDoEnderecoAberto.current = true;
      openEdit(prod);
    }
  }

  function openCreate(preselectCategoryId?: string) {
    setEditingProduct(null);
    setName("");
    setDescription("");
    setPrice("");
    setPromoPrice("");
    setCategoryId(preselectCategoryId ?? (categories.length > 0 ? categories[0].id : ""));
    setImageUrl("");
    setProductType(type === "beverage" ? "beverage" : "standard");
    setMaxExtras("");
    setIsDialogOpen(true);
  }

  // Search + collapsible category state (session-only)
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  function toggleCategory(catId: string) {
    setCollapsed((prev) => ({ ...prev, [catId]: !prev[catId] }));
  }

  const grouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filter = (p: any) =>
      !q || p.name?.toLowerCase().includes(q) || p.description?.toLowerCase().includes(q);

    const groups = categories.map((cat) => ({
      id: cat.id,
      name: cat.name,
      items: products.filter((p) => p.category_id === cat.id && filter(p)),
    }));
    const uncategorized = products.filter((p) => !p.category_id && filter(p));
    if (uncategorized.length) {
      groups.push({ id: "__uncategorized__", name: "Sem categoria", items: uncategorized });
    }
    return groups;
  }, [products, categories, search]);

  // Auto-expand categories that contain search matches
  const forceOpen = search.trim().length > 0;

  function openEdit(prod: any) {
    setEditingProduct(prod);
    setName(prod.name);
    setDescription(prod.description || "");
    setPrice(prod.price.toString());
    setPromoPrice(
      prod.flydelivery_promo_price != null
        ? String(prod.flydelivery_promo_price).replace(".", ",")
        : "",
    );
    setCategoryId(prod.category_id || "");
    setImageUrl(prod.image_url || "");
    setProductType(prod.product_type === "product" ? "standard" : prod.product_type);
    setMaxExtras(prod.max_extras != null ? String(prod.max_extras) : "");
    setIsDialogOpen(true);
  }

  async function handleSave() {
    if (!name || !price) {
      toast.error("Nome e preço são obrigatórios");
      return;
    }

    const numericPrice = parseFloat(price.replace(",", "."));
    const promo = lerPrecoPromocional(promoPrice, numericPrice);
    if (!promo.ok) {
      toast.error(promo.erro);
      return;
    }

    let maxExtrasValue: number | null = null;
    if (maxExtras.trim() !== "") {
      const parsed = parseInt(maxExtras, 10);
      if (!Number.isFinite(parsed) || parsed < 0) {
        toast.error("Limite de adicionais precisa ser um número de 0 ou mais");
        return;
      }
      maxExtrasValue = parsed;
    }

    setSaving(true);
    const payload = {
      name,
      description,
      price: numericPrice,
      category_id: productType === "beverage" ? null : categoryId || null,
      image_url: imageUrl,
      product_type:
        productType === "standard" && editingProduct?.product_type === "product"
          ? "product"
          : productType,
      pizzeria_id: pizzeriaId,
      max_extras: maxExtrasValue,
      active: editingProduct ? editingProduct.active : true,
      available: editingProduct ? editingProduct.available : true,
    };

    try {
      let externalId = editingProduct?.external_id;
      if (productType === "beverage" && (!pizzeriaSlug || !pizzeriaApiKey || !syncEndpoint)) {
        toast.error("O site da loja precisa estar conectado para publicar bebidas.");
        return;
      }

      if (pizzeriaSlug && pizzeriaApiKey) {
        if (editingProduct && !externalId) {
          // O vínculo pode ter sido preenchido enquanto o item estava aberto.
          const { data, error } = await supabase
            .from("menu_products")
            .select("external_id")
            .eq("id", editingProduct.id)
            .eq("pizzeria_id", pizzeriaId)
            .maybeSingle();
          if (error) {
            toast.error("Não foi possível consultar o vínculo do item. Tente salvar novamente.");
            return;
          }
          externalId = data?.external_id ?? undefined;
        }

        // Find external category ID
        const cat = categories.find((c) => c.id === categoryId);
        const rawExternalCategoryId = cat?.external_id ?? null;
        const SF_CAT_PREFIX = "sf_cat_";
        const normalizedExternalCategoryId =
          rawExternalCategoryId && rawExternalCategoryId.startsWith(SF_CAT_PREFIX)
            ? rawExternalCategoryId.slice(SF_CAT_PREFIX.length)
            : rawExternalCategoryId;

        console.log("[ProductSync] Category trace", {
          localCategoryId: categoryId || null,
          localCategoryName: cat?.name ?? null,
          externalCategoryId: rawExternalCategoryId,
          normalizedExternalCategoryId,
          finalCategoryIdSent: normalizedExternalCategoryId,
        });

        if (productType !== "beverage" && !normalizedExternalCategoryId) {
          toast.error(
            "Categoria não sincronizada com o site público. Sincronize/recadastre a categoria antes de salvar o produto.",
          );
          setSaving(false);
          return;
        }

        const syncResult = await syncToExternal({
          type: productType,
          action:
            editingProduct && (productType !== "beverage" || externalId) ? "update" : "create",
          id: editingProduct?.id,
          externalId,
          data: {
            ...payload,
            active:
              productType === "beverage" ? payload.active && payload.available : payload.active,
            external_category_id: normalizedExternalCategoryId,
          },
          pizzeriaSlug,
          pizzeriaApiKey,
          syncEndpoint,
        });

        if (!syncResult.success) {
          let errorMsg =
            "Não foi possível atualizar o cardápio público. Verifique a conexão com o site público.";

          if (syncResult.error === "404") {
            errorMsg = "Endpoint de sincronização não encontrado (404).";
          } else if (syncResult.error === "missing_external_id") {
            errorMsg =
              "Este item ainda não está vinculado ao site público. Sincronize o cardápio e tente salvar novamente.";
          } else if (syncResult.error === "timeout") {
            errorMsg = "O site público demorou para confirmar a alteração. Tente salvar novamente.";
          } else if (syncResult.error === "auth_error") {
            errorMsg = "Chave de autorização inválida ou sem permissão (401/403).";
          } else if (syncResult.error === "cors_error") {
            errorMsg =
              "Não consegui confirmar com o site público (a conexão falhou duas vezes seguidas). Verifique sua internet e tente salvar de novo.";
          } else if (syncResult.error === "html_response") {
            errorMsg = "Endpoint retornou HTML, mas era esperado JSON.";
          } else if (syncResult.error?.startsWith("api_error:")) {
            errorMsg = syncResult.error.replace("api_error:", "");
          }

          toast.error(errorMsg);
          setSaving(false);
          return;
        } else {
          externalId = syncResult.externalId;
        }
      }

      // A promoção entra só aqui, DEPOIS da sincronização com o site: ela vale
      // apenas no FlyDelivery e não pode viajar para o cardápio público.
      const finalPayload = {
        ...payload,
        flydelivery_promo_price: promo.valor,
        external_id: externalId,
        external_source: externalId ? "sitecreatorfly" : null,
        updated_at: new Date().toISOString(),
      };

      let error;
      if (editingProduct) {
        const { error: err } = await supabase
          .from("menu_products")
          .update(finalPayload)
          .eq("id", editingProduct.id);
        error = err;
      } else {
        const { error: err } = await supabase.from("menu_products").insert(finalPayload);
        error = err;
      }

      if (error) {
        toast.error("Erro ao salvar produto: " + error.message);
      } else {
        toast.success("Cardápio atualizado no site com sucesso.");
        setIsDialogOpen(false);
        if (onRefresh) onRefresh();
        else loadProducts();
      }
    } catch (e: any) {
      toast.error("Erro inesperado: " + e.message);
    } finally {
      setSaving(false);
    }
  }

  /**
   * Outra linha do painel usa o MESMO item do site e ainda precisa dele no ar?
   * Então esconder/excluir só esta linha NÃO pode esconder/excluir o item no
   * site (ver `lib/menu/itemCompartilhado`). Na dúvida (falha ao consultar),
   * não mexe no site: o pior caso é o site ficar como estava, nunca o produto
   * sumir do cardápio do cliente.
   */
  async function itemDoSiteEmUsoPorOutraLinha(prod: any): Promise<boolean> {
    if (!prod.external_id) return false;
    const { data, error } = await supabase
      .from("menu_products")
      .select("id, external_id, active, available")
      .eq("pizzeria_id", pizzeriaId);
    if (error) return true;
    return outraLinhaPrecisaDoItem(prod, data ?? []);
  }

  async function toggleStatus(prod: any, field: "active" | "available") {
    const newValue = !prod[field];

    const isDrink = prod.product_type === "beverage";
    const visible = newValue && (field === "active" ? prod.available !== false : prod.active !== false);
    // Escondendo uma linha cujo item do site é usado por outra linha ainda no
    // ar: só o painel muda; o site continua mostrando o produto.
    const poupaSite = !visible && (await itemDoSiteEmUsoPorOutraLinha(prod));
    const publishDrink = isDrink && !prod.external_id && visible;
    let externalId = prod.external_id;
    if (
      !poupaSite &&
      isDrink &&
      (externalId || publishDrink) &&
      (!pizzeriaSlug || !pizzeriaApiKey || !syncEndpoint)
    ) {
      toast.error("Conecte o site da loja para atualizar a bebida.");
      return;
    }

    if (!poupaSite && pizzeriaSlug && pizzeriaApiKey && (externalId || publishDrink)) {
      const syncResult = await syncToExternal({
        type: prod.product_type,
        action: publishDrink ? "create" : "status",
        id: prod.id,
        externalId,
        data: publishDrink ? { ...prod, active: true } : { value: isDrink ? visible : newValue },
        pizzeriaSlug,
        pizzeriaApiKey,
        syncEndpoint,
      });

      if (!syncResult.success) {
        let errorMsg =
          "Não foi possível atualizar o cardápio público. Verifique a conexão com o site público.";

        if (syncResult.error === "404") {
          errorMsg = "Endpoint de sincronização não encontrado (404).";
        } else if (syncResult.error === "auth_error") {
          errorMsg = "Chave de autorização inválida ou sem permissão (401/403).";
        } else if (syncResult.error === "cors_error") {
          errorMsg =
            "Não consegui confirmar com o site público (a conexão falhou duas vezes seguidas). Verifique sua internet e tente salvar de novo.";
        } else if (syncResult.error === "html_response") {
          errorMsg = "Endpoint retornou HTML, mas era esperado JSON.";
        } else if (syncResult.error?.startsWith("api_error:")) {
          errorMsg = syncResult.error.replace("api_error:", "");
        }

        toast.error(errorMsg);
        return;
      }
      if (publishDrink) externalId = syncResult.externalId;
    }

    const updateData: any = {};
    updateData[field] = newValue;
    if (publishDrink) {
      if (!externalId) {
        toast.error("O site não confirmou o cadastro da bebida.");
        return;
      }
      updateData.external_id = externalId;
      updateData.external_source = "sitecreatorfly";
    }

    const { error } = await supabase
      .from("menu_products")
      .update({ ...updateData, updated_at: new Date().toISOString() })
      .eq("id", prod.id);

    if (error) {
      toast.error("Erro ao atualizar: " + error.message);
    } else {
      toast.success("Cardápio atualizado no site com sucesso.");
      if (onRefresh) onRefresh();
      else loadProducts();
    }
  }

  async function handleDelete(prod: any) {
    if (!confirm("Tem certeza que deseja excluir este produto?")) return;

    // Excluir a cópia repetida não pode excluir o item do site que outra
    // linha ainda usa.
    const poupaSite = await itemDoSiteEmUsoPorOutraLinha(prod);

    if (!poupaSite && pizzeriaSlug && pizzeriaApiKey && prod.external_id) {
      const syncResult = await syncToExternal({
        type: prod.product_type,
        action: "delete",
        externalId: prod.external_id,
        pizzeriaSlug,
        pizzeriaApiKey,
        syncEndpoint,
      });

      if (!syncResult.success) {
        let errorMsg =
          "Não foi possível atualizar o cardápio público. Verifique a conexão com o site público.";

        if (syncResult.error === "404") {
          errorMsg = "Endpoint de sincronização não encontrado (404).";
        } else if (syncResult.error === "auth_error") {
          errorMsg = "Chave de autorização inválida ou sem permissão (401/403).";
        } else if (syncResult.error === "cors_error") {
          errorMsg =
            "Não consegui confirmar com o site público (a conexão falhou duas vezes seguidas). Verifique sua internet e tente salvar de novo.";
        } else if (syncResult.error === "html_response") {
          errorMsg = "Endpoint retornou HTML, mas era esperado JSON.";
        } else if (syncResult.error?.startsWith("api_error:")) {
          errorMsg = syncResult.error.replace("api_error:", "");
        }

        toast.error(errorMsg);
        return;
      }
    }

    const { error } = await supabase.from("menu_products").delete().eq("id", prod.id);

    if (error) {
      toast.error("Erro ao excluir produto: " + error.message);
    } else {
      toast.success("Cardápio atualizado no site com sucesso.");
      if (onRefresh) onRefresh();
      else loadProducts();
    }
  }

  const filteredFlat = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) => p.name?.toLowerCase().includes(q) || p.description?.toLowerCase().includes(q),
    );
  }, [products, search]);

  if (loading) {
    return (
      <div className="flex h-32 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const isBeverage = type === "beverage";

  const renderProductCard = (prod: any) => (
    <Card
      key={prod.id}
      className={`overflow-hidden transition-all hover:border-primary/30 ${!prod.active ? "opacity-60 bg-muted/30" : ""}`}
    >
      {prod.image_url ? (
        <div className="h-40 w-full overflow-hidden bg-muted">
          <img src={prod.image_url} alt={prod.name} className="h-full w-full object-cover" />
        </div>
      ) : (
        <div className="h-40 w-full bg-muted flex items-center justify-center">
          <ImageIcon className="h-8 w-8 text-muted-foreground/30" />
        </div>
      )}
      <CardContent className="p-4 space-y-3">
        <div className="flex justify-between items-start gap-2">
          <div>
            <h4 className="font-bold line-clamp-1">{prod.name}</h4>
            <p className="text-xs text-muted-foreground">
              {prod.menu_categories?.name || "Sem categoria"}
            </p>
          </div>
          <div className="text-right">
            <p className="font-bold text-primary">R$ {prod.price.toFixed(2)}</p>
            {prod.flydelivery_promo_price != null && prod.flydelivery_promo_price < prod.price ? (
              <p className="text-[10px] font-semibold text-success">
                App: R$ {Number(prod.flydelivery_promo_price).toFixed(2)}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="flex items-center gap-1.5 bg-muted/50 px-2 py-1 rounded-md text-[10px] font-medium">
            <span className={prod.available ? "text-success" : "text-destructive"}>
              {prod.available ? "Disponível" : "Indisponível"}
            </span>
            <Switch
              checked={prod.available}
              onCheckedChange={() => toggleStatus(prod, "available")}
              className="h-4 w-7 data-[state=checked]:bg-success"
            />
          </div>
          <div className="flex items-center gap-1.5 bg-muted/50 px-2 py-1 rounded-md text-[10px] font-medium ml-auto">
            <span>Ativo</span>
            <Switch
              checked={prod.active}
              onCheckedChange={() => toggleStatus(prod, "active")}
              className="h-4 w-7"
            />
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 pt-2 border-t">
          <Button variant="ghost" size="icon" className="h-11 w-11" onClick={() => openEdit(prod)}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 text-destructive"
            onClick={() => handleDelete(prod)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center gap-3">
        <h3 className="text-lg font-semibold">{title}</h3>
        {/* Alvo do guia de configuração de loja nova. */}
        <Button onClick={() => openCreate()} className="gap-2" data-guia="novo-produto">
          <Plus className="h-4 w-4" /> Novo Item
        </Button>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar produto..."
          className="pl-9"
        />
      </div>

      {isBeverage ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredFlat.map(renderProductCard)}
          {!filteredFlat.length && (
            <div className="col-span-full text-center py-12 border border-dashed rounded-lg text-muted-foreground">
              Nenhum produto encontrado.
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {grouped.map((group) => {
            const isOpen = forceOpen ? group.items.length > 0 : !collapsed[group.id];
            const isReal = group.id !== "__uncategorized__";
            return (
              <div key={group.id} className="border rounded-lg overflow-hidden">
                <div className="flex items-center justify-between gap-2 bg-muted/40 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => toggleCategory(group.id)}
                    className="flex items-center gap-2 flex-1 text-left"
                  >
                    {isOpen ? (
                      <ChevronDown className="h-4 w-4" />
                    ) : (
                      <ChevronRight className="h-4 w-4" />
                    )}
                    <span className="font-semibold">{group.name}</span>
                    <span className="text-xs text-muted-foreground">({group.items.length})</span>
                  </button>
                  {isReal && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="gap-1 h-7"
                      onClick={() => openCreate(group.id)}
                    >
                      <Plus className="h-3.5 w-3.5" /> Novo
                    </Button>
                  )}
                </div>
                {isOpen && (
                  <div className="p-3">
                    {group.items.length ? (
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {group.items.map(renderProductCard)}
                      </div>
                    ) : (
                      <div className="text-center py-6 text-sm text-muted-foreground">
                        <p className="mb-2">Nenhum produto cadastrado.</p>
                        {isReal && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-1"
                            onClick={() => openCreate(group.id)}
                          >
                            <Plus className="h-3.5 w-3.5" /> Criar Produto
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {!grouped.length && (
            <div className="text-center py-12 border border-dashed rounded-lg text-muted-foreground">
              Nenhuma categoria cadastrada.
            </div>
          )}
        </div>
      )}

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingProduct ? "Editar Item" : "Novo Item"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4 max-h-[70vh] overflow-y-auto px-1">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2 col-span-2">
                <Label htmlFor="prod-name">Nome</Label>
                <Input
                  id="prod-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex: Margherita, Coca-Cola 350ml"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="prod-price">Preço (R$)</Label>
                <Input
                  id="prod-price"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="0,00"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="prod-promo">Promoção no app (R$)</Label>
                <Input
                  id="prod-promo"
                  value={promoPrice}
                  onChange={(e) => setPromoPrice(e.target.value)}
                  placeholder="Opcional"
                  aria-describedby="prod-promo-ajuda"
                />
              </div>
              <p id="prod-promo-ajuda" className="col-span-2 -mt-2 text-xs text-muted-foreground">
                Preço promocional que vale <strong>só no app FlyDelivery</strong>. Precisa ser menor que
                o preço normal. No site de pedidos e no balcão continua o preço normal. Deixe vazio
                para não ter promoção.
              </p>
              {productType !== "beverage" && (
                <div className="space-y-2">
                  <Label htmlFor="prod-cat">Categoria</Label>
                  <Select value={categoryId} onValueChange={setCategoryId}>
                    <SelectTrigger id="prod-cat">
                      <SelectValue placeholder="Selecione..." />
                    </SelectTrigger>
                    <SelectContent>
                      {categories.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="prod-type">Tipo</Label>
              <Select value={productType} onValueChange={setProductType}>
                <SelectTrigger id="prod-type">
                  <SelectValue placeholder="Selecione..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">Padrão / Produto</SelectItem>
                  <SelectItem value="flavor">{vocabulario.tipoSabor}</SelectItem>
                  <SelectItem value="beverage">Bebida</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {productType !== "beverage" && (
              <div className="space-y-2">
                <Label htmlFor="prod-desc">Descrição</Label>
                <Input
                  id="prod-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ingredientes, detalhes..."
                />
              </div>
            )}

            {productType !== "beverage" && (
              <div className="space-y-2">
                <Label htmlFor="prod-max-extras">Limite de adicionais</Label>
                <Input
                  id="prod-max-extras"
                  type="number"
                  min={0}
                  inputMode="numeric"
                  value={maxExtras}
                  onChange={(e) => setMaxExtras(e.target.value)}
                  placeholder="Sem limite"
                  aria-describedby="prod-max-extras-ajuda"
                />
                <p id="prod-max-extras-ajuda" className="text-xs text-muted-foreground">
                  Quantos adicionais o cliente pode marcar neste item (ex.: 2). Deixe vazio para não
                  ter limite.
                </p>
              </div>
            )}

            <div className="space-y-2">
              <Label>Imagem</Label>
              <ImageUpload
                value={imageUrl}
                onChange={(url) => setImageUrl(url ?? "")}
                folder="products"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDialogOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : "Salvar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
