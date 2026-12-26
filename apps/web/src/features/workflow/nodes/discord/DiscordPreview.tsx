import { useMemo } from "react";
import { Image } from "lucide-react";
import { buildDiscordMessages, type DiscordConfig } from "../../../../../../../packages/shared/src/discordMessage.js";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
import { validViewerItems } from "../../components/data-viewer/dataViewerUtils";
import { discordErrorKey } from "./discordErrors";

type Props = {
  config: DiscordConfig;
  input: unknown[] | null;
  mockText?: string;
  direct: boolean;
};

function renderPreview({ config, input, mockText, direct }: Props) {
  if (mockText !== undefined) {
    try { input = JSON.parse(mockText); }
    catch { return { hint: "invalidStepInput" } as const; }
  } else if (!direct) return { hint: "discordDirectOnly" } as const;
  if (!validViewerItems(input)) return { hint: mockText !== undefined ? "invalidStepInput" : "discordNoInput" } as const;
  if (!input.length) return { hint: "discordNoItems" } as const;
  try {
    return { count: input.length, messages: buildDiscordMessages(config, input) };
  } catch (error) {
    return { hint: (error instanceof Error && discordErrorKey(error.message)) || "discordInvalidConfig" } as const;
  }
}

export default function DiscordPreview({ config, input, mockText, direct }: Props) {
  const { language } = usePreferences();
  const preview = useMemo(() => renderPreview({ config, input, mockText, direct }), [config, input, mockText, direct]);
  const clock = (date: Date) => date.toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" });
  return (
    <div className="discord-preview">
      {preview.hint ? <p className="discord-notice" role="status">{t(language, preview.hint)}</p> : <>
        <p>{t(language, "discordMessageCount", { items: preview.count, messages: preview.messages.length })}</p>
        {preview.messages.map((message, index) => {
          const embed = message.embeds?.[0];
          return (
            <article key={index}>
              <img src="/images/brand/LOGO-OD.svg" width={32} height={32} alt="" />
              <div>
                <strong>OVERDRIVE</strong><small>{t(language, "discordApp")}</small>
                {embed ? <div className="discord-card" style={{ borderLeftColor: config.color }}>
                  {embed.title && <strong>{embed.title}</strong>}
                  <div>{embed.description}</div>
                  {/* Do not make the editor's browser fetch a URL supplied by another board member. */}
                  {embed.image && <p className="discord-image"><Image size={16} aria-hidden />{new URL(embed.image.url).hostname}</p>}
                  {embed.timestamp && <time dateTime={embed.timestamp}>{clock(new Date(embed.timestamp))}</time>}
                </div> : <div>{message.content?.replace(/<t:(\d{1,11}):t>/g, (_, seconds) => clock(new Date(Number(seconds) * 1000)))}</div>}
              </div>
            </article>
          );
        })}
      </>}
      <p>{t(language, "discordPreviewNote")}</p>
    </div>
  );
}
