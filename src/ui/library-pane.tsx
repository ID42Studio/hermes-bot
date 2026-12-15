import { useMemo, useState } from "react";
import type { MessageKey } from "../i18n";
import { filesInConversation } from "../files/collect";
import { fileKind, type ChatFile } from "../files/refs";
import type { TimelineItem } from "../chat/reduce";
import { FileCards } from "./files-view";
import {
  groupLibraryFiles,
  selectLibraryFiles,
  type LibraryBucket,
  type LibraryFilter,
} from "./library";

const PREVIEW = 3;

const FILTERS: { id: LibraryFilter; label: MessageKey }[] = [
  { id: "all", label: "panel.filterAll" },
  { id: "media", label: "panel.filterMedia" },
  { id: "files", label: "panel.filterFiles" },
];

const BUCKET_LABEL: Record<LibraryBucket, MessageKey> = {
  today: "panel.today",
  week: "panel.week",
  older: "panel.older",
};

export function LibraryPane(props: {
  t: (key: MessageKey) => string;
  items: TimelineItem[];
  serverUrl: string;
  profile: string;
  onOpened?: () => void;
}) {
  const { t } = props;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [open, setOpen] = useState<Partial<Record<LibraryBucket, boolean>>>({});
  const stamped = useMemo(() => {
    const at = Date.now();
    return filesInConversation(props.items).map((file) => ({
      ...file,
      kind: fileKind(file.name),
      at,
    }));
  }, [props.items]);
  const selected = selectLibraryFiles(stamped, query, filter);
  const groups = groupLibraryFiles(selected, Date.now());

  return (
    <div className="library-pane" data-testid="files-sheet">
      <p className="note">{t("files.note")}</p>
      <input
        className="library-search"
        type="search"
        value={query}
        data-testid="library-search"
        aria-label={t("panel.search")}
        placeholder={t("panel.search")}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="library-filters" role="toolbar" aria-label={t("panel.library")}>
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={filter === item.id ? "chip selected" : "chip"}
            aria-pressed={filter === item.id}
            data-testid={`library-filter-${item.id}`}
            onClick={() => setFilter(item.id)}
          >
            {t(item.label)}
          </button>
        ))}
      </div>
      {groups.length === 0 ? <p className="note">{t("panel.libraryEmpty")}</p> : null}
      {groups.map((group) => {
        const expanded = open[group.bucket] === true;
        const visible = expanded ? group.files : group.files.slice(0, PREVIEW);
        return (
          <section key={group.bucket} className="library-group">
            <h3>{t(BUCKET_LABEL[group.bucket])}</h3>
            <FileCards
              t={t}
              files={visible.map(asChatFile)}
              serverUrl={props.serverUrl}
              profile={props.profile}
              onOpened={props.onOpened}
            />
            {group.files.length > PREVIEW ? (
              <button
                type="button"
                className="text-more"
                onClick={() => setOpen((current) => ({ ...current, [group.bucket]: !expanded }))}
              >
                {expanded ? t("panel.showLess") : t("panel.showMore")}
              </button>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

function asChatFile(file: ChatFile & { kind: string; at: number }): ChatFile {
  return { path: file.path, name: file.name, source: file.source, previewUrl: file.previewUrl };
}
