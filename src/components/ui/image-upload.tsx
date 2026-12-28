import { useCallback, useRef, useState } from "react";
import { Upload, X, Loader2, ImageIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { medidasFinais } from "@/lib/imagem/medidas";

const BUCKET = "menu-images";
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * O maior lado que uma foto de produto pode ter depois do envio.
 *
 * No cardápio, a foto aparece num espaço de mais ou menos 350 pontos de
 * largura no celular. Guardar 1600 obrigava o navegador do cliente a abrir a
 * foto inteira, em tamanho grande, e só então encolher para caber — para cada
 * produto da lista. É como levar a caixa fechada da geladeira até a mesa para
 * servir um copo de refrigerante: o copo é o mesmo, o esforço não.
 *
 * Medido num cardápio de 200 produtos, com o processador 4x mais lento (um
 * Android intermediário): 6 segundos de rolagem custavam 653 milissegundos de
 * desenho com fotos de 1600, e 299 com fotos pequenas. Menos da metade.
 *
 * 900 dá folga de sobra: cobre o celular de tela grande e o computador, e
 * ainda sobra resolução se um dia a foto for usada maior.
 *
 * MAS ISSO VALE PARA FOTO DE PRODUTO. A capa do cardápio ocupa a largura
 * inteira da tela — 1440 pontos num computador comum, o dobro numa tela
 * retina — e a logo aparece com quase 400. Encolhidas para 900, as duas
 * ficavam borradas, como ampliar uma foto 3x4 para virar pôster. Por isso
 * quem envia capa, logo e foto de categoria passa um limite maior
 * (`maxDimension`).
 */
const MAX_DIMENSION = 900;

const SIGNED_URL_TTL = 60 * 60 * 24 * 365 * 50; // ~50 years
// Cada foto enviada ganha um nome único, então o arquivo de um endereço nunca
// muda: o celular do cliente pode guardá-la por um ano em vez do padrão de
// 1 hora, e o cardápio reaberto mostra as fotos sem esperar o servidor.
const CACHE_UM_ANO = String(60 * 60 * 24 * 365);
const ACCEPTED = ["image/jpeg", "image/jpg", "image/png", "image/webp"];

interface ImageUploadProps {
  value?: string | null;
  onChange: (url: string | null) => void;
  folder?: string;
  disabled?: boolean;
  className?: string;
  /**
   * O maior lado guardado, em pontos. Sem ele, vale o limite das fotos de
   * produto (900). Capa usa `LIMITE_CAPA`, logo usa `LIMITE_LOGO` e categoria
   * usa `LIMITE_CATEGORIA`
   * (`@/lib/imagem/medidas`).
   */
  maxDimension?: number;
}

async function compressIfNeeded(file: File, limite: number): Promise<Blob> {
  // A decisão é pelo TAMANHO DA FOTO, não pelo peso do arquivo.
  //
  // Antes, um arquivo WebP com menos de 800 KB passava direto — mesmo tendo
  // 4000 pontos de largura. E é justamente esse o caso que pesa: WebP comprime
  // tão bem que uma foto enorme cabe em poucos KB no disco, mas ao ser aberta
  // na tela do cliente ela volta a ocupar o tamanho original na memória. É a
  // barraca de camping: dobrada cabe na mochila, montada ocupa a sala inteira.
  const bitmap = await createImageBitmap(file);
  const maiorLado = Math.max(bitmap.width, bitmap.height);
  if (file.type === "image/webp" && maiorLado <= limite) {
    bitmap.close();
    return file;
  }
  const { largura: w, altura: h } = medidasFinais(bitmap.width, bitmap.height, limite);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    return file;
  }
  // Encolher com a suavização no máximo evita o serrilhado nas bordas das
  // letras da logo e nos contornos da foto.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  // Libera a foto aberta na memória; num envio em lote isso evita a aba
  // engasgar depois da décima imagem.
  bitmap.close();
  return await new Promise<Blob>((resolve) => {
    canvas.toBlob(
      (blob) => resolve(blob ?? file),
      "image/webp",
      // Imagem grande (capa, logo) aparece em destaque: um pouco mais de
      // qualidade custa pouco peso e evita manchas no degradê do céu da foto.
      limite > MAX_DIMENSION ? 0.9 : 0.85
    );
  });
}

export function ImageUpload({
  value,
  onChange,
  folder = "misc",
  disabled,
  className,
  maxDimension = MAX_DIMENSION,
}: ImageUploadProps) {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = useCallback(
    async (file: File) => {
      if (!ACCEPTED.includes(file.type)) {
        toast.error("Formato inválido. Use JPG, PNG ou WEBP.");
        return;
      }
      if (file.size > MAX_BYTES) {
        toast.error("Imagem maior que 10MB.");
        return;
      }
      setUploading(true);
      setProgress(10);
      try {
        const blob = await compressIfNeeded(file, maxDimension);
        setProgress(40);
        const ext = blob.type === "image/webp" ? "webp" : file.name.split(".").pop() || "jpg";
        const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from(BUCKET)
          .upload(path, blob, {
            contentType: blob.type,
            upsert: false,
            cacheControl: CACHE_UM_ANO,
          });
        if (upErr) throw upErr;
        setProgress(80);
        const { data: signed, error: signErr } = await supabase.storage
          .from(BUCKET)
          .createSignedUrl(path, SIGNED_URL_TTL);
        if (signErr || !signed?.signedUrl) throw signErr ?? new Error("no signed url");
        setProgress(100);
        onChange(signed.signedUrl);
        toast.success("Imagem enviada.");
      } catch (e: any) {
        console.error("[ImageUpload]", e);
        toast.error("Falha ao enviar imagem: " + (e?.message || "erro desconhecido"));
      } finally {
        setUploading(false);
        setTimeout(() => setProgress(0), 500);
      }
    },
    [folder, onChange, maxDimension]
  );

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  return (
    <div className={cn("space-y-2", className)}>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        onClick={() => !disabled && !uploading && inputRef.current?.click()}
        className={cn(
          "relative flex min-h-32 cursor-pointer flex-col items-center justify-center rounded-md border-2 border-dashed p-4 transition-colors",
          dragOver ? "border-primary bg-primary/5" : "border-muted-foreground/30 hover:border-primary/50",
          disabled && "opacity-50 cursor-not-allowed"
        )}
      >
        {value ? (
          <div className="relative w-full">
            <img src={value} alt="Preview" className="mx-auto max-h-40 rounded object-contain" />
            <Button
              type="button"
              size="icon"
              variant="destructive"
              className="absolute -right-2 -top-2 h-7 w-7"
              onClick={(e) => {
                e.stopPropagation();
                onChange(null);
              }}
              disabled={disabled || uploading}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        ) : uploading ? (
          <div className="flex flex-col items-center gap-2 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin" />
            <span className="text-sm">Enviando... {progress}%</span>
            <div className="h-1.5 w-40 overflow-hidden rounded bg-muted">
              <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 text-muted-foreground">
            <ImageIcon className="h-8 w-8" />
            <span className="text-sm font-medium">Arraste uma imagem ou clique para enviar</span>
            <span className="text-xs">JPG, PNG ou WEBP • até 10MB</span>
          </div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED.join(",")}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
            e.target.value = "";
          }}
        />
      </div>
      {value && !uploading && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => inputRef.current?.click()}
          disabled={disabled}
        >
          <Upload className="mr-2 h-4 w-4" /> Substituir imagem
        </Button>
      )}
    </div>
  );
}
