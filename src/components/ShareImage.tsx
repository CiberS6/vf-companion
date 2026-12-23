import { useEffect, useState } from "react";
import { useI18n } from "../i18n/index.tsx";
import { Notice } from "./ui.tsx";

/** Botão que desenha uma imagem PNG e depois a deixa partilhar ou guardar. */
export function ShareImage({ draw, name, alt }: { draw: () => Promise<Blob>; name: string; alt: string }) {
  const { t } = useI18n();
  const [image, setImage] = useState<{ url: string; file: File } | null>(null);
  const [state, setState] = useState<"" | "busy" | "failed">("");
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url); }, [image]);

  const create = async () => {
    setState("busy");
    try {
      const blob = await draw();
      setImage({ url: URL.createObjectURL(blob), file: new File([blob], `${name.replace(/[^\w-]+/g, "_")}.png`, { type: "image/png" }) });
      setState("");
    } catch (error) {
      console.error(error);
      setState("failed");
    }
  };
  const canShare = image && navigator.canShare?.({ files: [image.file] });
  // Fechar o menu de partilha conta como erro para o browser, mas não é um problema.
  const share = () => { if (image) navigator.share({ files: [image.file] }).catch(() => {}); };

  if (!image) {
    return (
      <>
        <button type="button" className="ghost" disabled={state === "busy"} onClick={() => void create()}>{state === "busy" ? t.common.drawing : t.common.createImage}</button>
        {state === "failed" && <Notice tone="error">{t.common.imageFailed}</Notice>}
      </>
    );
  }
  return (
    <div className="share-image">
      <img src={image.url} alt={alt} />
      <div className="mark-buttons">
        {canShare && <button type="button" className="ghost" onClick={share}>{t.common.share}</button>}
        <a className="ghost" href={image.url} download={image.file.name}>{t.common.saveImage}</a>
        <button type="button" className="ghost" onClick={() => setImage(null)}>{t.common.close}</button>
      </div>
    </div>
  );
}
