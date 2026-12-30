import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Code2, Copy, Search } from "lucide-react";
import Checkbox from "../../../../components/ui/Checkbox";
import type { Outcome, OutputTab } from "./httpRequestTypes";
import { asRows, valueText } from "./httpRequestUtils";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";

export default function HttpRequestResultPanel({ result, status, error, context, resetToken }: { result: Outcome | null; status: "idle" | "running" | "success" | "failed" | "cancelled"; error: string; context: Record<string, unknown>; resetToken: number }) {
  const { language } = usePreferences();
  const [outputTab, setOutputTab] = useState<OutputTab>("Table");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [districtOnly, setDistrictOnly] = useState(false);
  const [bikesOnly, setBikesOnly] = useState(false);
  const [keywordOnly, setKeywordOnly] = useState(false);
  useEffect(() => setPage(1), [resetToken]);
  const dataRows = useMemo(() => result?.type === "json" ? asRows(result.data) : [], [result]);
  const filteredRows = useMemo(() => dataRows.filter((row) => {
    const area = !districtOnly || !context.district || String(row.sarea ?? "") === String(context.district);
    const bikes = !bikesOnly || Number(row.available_rent_bikes ?? 0) >= Number(context.minBikes ?? 1);
    const keyword = !keywordOnly || !context.keyword || String(row.sna ?? "").includes(String(context.keyword));
    const match = !search || Object.values(row).some((value) => valueText(value).toLowerCase().includes(search.toLowerCase()));
    return area && bikes && keyword && match;
  }), [dataRows, context, districtOnly, bikesOnly, keywordOnly, search]);
  const columns = useMemo(() => Array.from(new Set(filteredRows.slice(0, 50).flatMap((row) => Object.keys(row)))), [filteredRows]);
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const visible = filteredRows.slice((page - 1) * pageSize, page * pageSize);
  return <section className="output-panel">
    <div className="panel-heading"><div className="output-title"><b>{t(language, "executionOutput")}</b>{result && <CheckCircle2 size={17} color="#16a34a" />}</div><div className="tabs">{(["Schema", "Table", "JSON"] as OutputTab[]).map((tab) => <button key={tab} className={outputTab === tab ? "chosen" : ""} onClick={() => setOutputTab(tab)}>{tab === "Schema" ? t(language, "dataSchema") : tab === "Table" ? t(language, "dataTable") : tab}</button>)}</div></div>
    <div className="output-content">
      {error && <div className="error-banner"><AlertTriangle size={16} />{error}</div>}
      {status === "running" && <div className="empty"><b>{t(language, "httpFetching")}</b><span>{t(language, "httpWaiting")}</span></div>}
      {!result && status === "idle" && <div className="empty"><Code2 size={38} color="#b1b6c3" /><b>{t(language, "httpNoOutput")}</b><span>{t(language, "httpExecuteHint")}</span></div>}
      {result && <>
        <div className="stats"><strong className={result.statusCode < 300 ? "ok" : "notok"}>{result.statusCode} {result.statusText}</strong><span>{result.durationMs} ms</span><span>{typeof result.itemCount === "number" ? t(language, result.itemCount === 1 ? "dataItemSingular" : "dataItemCount", { count: result.itemCount }) : "—"}</span><span>{(result.responseBytes / 1024).toFixed(1)} KB</span></div>
        {result.type === "json" ? <>
          <div className="mapping" style={{ padding: "10px 12px" }}><div className="section-title">{t(language, "httpLocalFilter")}</div>
            <label><Checkbox checked={districtOnly} onChange={(event) => { setDistrictOnly(event.target.checked); setPage(1); }} /> {t(language, "httpDistrict", { value: valueText(context.district ?? "大安區") })}</label>
            <label><Checkbox checked={bikesOnly} onChange={(event) => { setBikesOnly(event.target.checked); setPage(1); }} /> {t(language, "httpBikes", { value: valueText(context.minBikes ?? 1) })}</label>
            <label><Checkbox checked={keywordOnly} onChange={(event) => { setKeywordOnly(event.target.checked); setPage(1); }} /> {t(language, "httpStation", { value: valueText(context.keyword ?? "捷運") })}</label>
            <small>{t(language, "httpFiltered", { count: filteredRows.length, total: dataRows.length })}</small>
          </div>
          {outputTab === "Table" ? <>
            <div className="filter"><Search size={15} /><input placeholder={t(language, "searchDataHint")} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} /></div>
            <div className="table-scroll"><table><thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{visible.map((row, index) => <tr key={index}>{columns.map((column) => <td key={column}>{valueText(row[column])}</td>)}</tr>)}</tbody></table></div>
            <div className="pagination"><button disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>‹</button><span>{page} / {pageCount}</span><button disabled={page >= pageCount} onClick={() => setPage((current) => current + 1)}>›</button><select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>{[25, 50, 100].map((size) => <option key={size}>{size}</option>)}</select></div>
          </> : outputTab === "Schema" ? <div className="schema-list">{columns.map((column) => <div className="schema-row" key={column}><b>{column}</b><span>{Array.isArray(filteredRows[0]?.[column]) ? "array" : typeof filteredRows[0]?.[column]}</span><small>{valueText(filteredRows[0]?.[column])}</small></div>)}</div> : <div className="json-output"><button className="copy" onClick={() => void navigator.clipboard.writeText(JSON.stringify(filteredRows, null, 2))}><Copy size={14} /> {t(language, "uiCopy")}</button><pre>{JSON.stringify(filteredRows, null, 2)}</pre></div>}
        </> : <pre className="raw-output">{result.type === "text" ? String(result.data) : t(language, "httpEmptyResponse")}</pre>}
        <details className="details"><summary>{t(language, "workflowResponseHeaders")}</summary><pre>{JSON.stringify(result.headers, null, 2)}</pre></details>
      </>}
    </div>
  </section>;
}
