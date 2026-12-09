// Database tab: every unique and base of the game, apart from the Items tab (which keeps what the build wears and,
// for a picked slot, what fits it). One list at a time (uniques or bases) with its filters, and the picked entry's
// card beside it: tooltip, engine comparison, add / equip / craft.
import { useCallback, useState } from "react";
import * as api from "../api";
import { CatalogBlock, DbDetail, KindFilter, kindsFor, PieceFilter, SortSelect, useItemDb, type CatalogSort } from "../components/ItemCatalog";
import type { Piece } from "../itemTypes";

export function DatabasePage() {
  const { db, err } = useItemDb();
  const [kind, setKind] = useState<api.DbKind>("unique");
  const [q, setQ] = useState({ unique: "", base: "" });
  const [piece, setPiece] = useState<{ unique: Piece | ""; base: Piece | "" }>({ unique: "", base: "" });
  const [type, setType] = useState({ unique: "", base: "" });
  const [sort, setSort] = useState<{ unique: CatalogSort; base: CatalogSort }>({ unique: "desc", base: "desc" });
  const [sel, setSel] = useState<{ unique: api.DbEntry | null; base: api.DbEntry | null }>({ unique: null, base: null });
  const [shown, setShown] = useState<number | null>(null);
  const onCount = useCallback((n: number) => setShown(n), []);

  const list = (kind === "unique" ? db?.uniques : db?.bases) ?? [];
  const picked = sel[kind];
  return (
    <div className="page-inner db-page">
      <div className="page-head">
        <h2>Database</h2>
        <div className="segmented" role="tablist" aria-label="List">
          {(["unique", "base"] as const).map((k) => (
            <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "active" : ""} onClick={() => (setKind(k), setShown(null))}>
              {k === "unique" ? "Uniques" : "Bases"}
              {db ? <span className="muted"> {(k === "unique" ? db.uniques : db.bases).length}</span> : null}
            </button>
          ))}
        </div>
        <div className="block-filters db-filters">
          <PieceFilter value={piece[kind]} onChange={(p) => (setPiece({ ...piece, [kind]: p }), setType({ ...type, [kind]: "" }))} />
          <KindFilter kinds={kindsFor(list, null, piece[kind])} value={type[kind]} onChange={(v) => setType({ ...type, [kind]: v })} />
          <SortSelect kind={kind} value={sort[kind]} onChange={(v) => setSort({ ...sort, [kind]: v })} />
          <input
            className="small-input db-search"
            value={q[kind]}
            onChange={(e) => setQ({ ...q, [kind]: e.target.value })}
            placeholder={kind === "unique" ? "Name or effect" : "Base or implicit"}
            aria-label="Search"
          />
          {shown !== null && shown !== list.length && <span className="muted small">{shown} shown</span>}
        </div>
      </div>
      {err ? (
        <p className="neg">{err}</p>
      ) : !db ? (
        <p className="muted">Loading…</p>
      ) : (
        <div className="db-split">
          <section className="card db-list-card">
            <CatalogBlock
              key={kind}
              kind={kind}
              list={list}
              slot={null}
              q={q[kind]}
              piece={piece[kind]}
              sort={sort[kind]}
              itemKind={type[kind]}
              onCount={onCount}
              selectedKey={picked?.key}
              onPick={(e) => setSel({ ...sel, [kind]: e })}
            />
          </section>
          <section className="card db-detail-card">
            {picked ? (
              <DbDetail key={`${kind}:${picked.key}`} kind={kind} entry={picked} slot={null} onDone={() => {}} />
            ) : (
              <p className="muted db-empty">
                Pick {kind === "unique" ? "a unique" : "a base"} to see its tooltip and what it brings to your build. Right-click an entry to add or equip it
                directly.
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
