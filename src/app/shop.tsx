"use client";
import { useCallback, useEffect, useState } from "react";
import { Art } from "./art";
import { api } from "./client";
import type { menu, search } from "../lib/catalogue";
import type { Cart } from "../lib/cart";
import type { Order } from "../lib/orders";
import type { Preview } from "../agent/types";

export interface Shop { cart: Cart; add: (dishId: string, quantity?: number) => Promise<void>; setQuantity: (dishId: string, quantity: number) => Promise<void>; share: (restaurantId: string) => Promise<void> }
type Results = Awaited<ReturnType<typeof search>>;
type Menu = Awaited<ReturnType<typeof menu>>;
type MenuDish = Menu["dishes"][number];
const CUISINES = ["Biryani", "South Indian", "North Indian", "Chinese", "Street Food", "Healthy", "Seafood", "Desserts"];

export const Veg = ({ type }: { type: string }) => <i className={`veg ${type}`} role="img" aria-label={type === "nonveg" ? "non-vegetarian" : type} />;

export function Stepper({ dishId, name, shop }: { dishId: string; name: string; shop: Shop }) {
  const [busy, setBusy] = useState(false);
  const n = shop.cart.items.find((i) => i.dish_id === dishId)?.quantity ?? 0;
  const go = async (f: () => Promise<void>) => { setBusy(true); await f(); setBusy(false); };
  if (!n) return <button className="btn slim" disabled={busy} aria-label={`Add ${name}`} onClick={() => go(() => shop.add(dishId))}>Add</button>;
  return <span className="stepper">
    <button disabled={busy} aria-label={`One less ${name}`} onClick={() => go(() => shop.setQuantity(dishId, n - 1))}>−</button><span aria-live="polite">{n}</span>
    <button disabled={busy || n >= 20} aria-label={`One more ${name}`} onClick={() => go(() => shop.setQuantity(dishId, n + 1))}>+</button></span>;
}

/* ---------- Browse ---------- */
export function Browse({ shop, city, profileKey }: { shop: Shop; city: string; profileKey: string }) {
  const [query, setQuery] = useState("");
  const [cuisine, setCuisine] = useState("");
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [sort, setSort] = useState("rating");
  const [data, setData] = useState<Results | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(async () => {
      const q = new URLSearchParams({ limit: "20", include_closed: "true", sort_by: sort });
      if (query.trim()) q.set("query", query.trim());
      if (cuisine) q.set("cuisine", cuisine);
      if (on.veg) q.set("veg_only", "true");
      if (on.cheap) q.set("max_price", "200");
      if (on.fast) q.set("max_eta_minutes", "30");
      if (on.top) q.set("min_rating", "4");
      const r = await api<Results>(`/api/restaurants?${q}`);
      if (stale) return;
      setError(r.ok ? "" : r.message);
      if (r.ok) setData(r.data);
    }, query ? 250 : 0);
    return () => { stale = true; clearTimeout(timer); };
  }, [query, cuisine, on, sort, profileKey]);

  if (open) return <MenuView key={open + profileKey} id={open} shop={shop} back={() => setOpen(null)} />;
  const list = [...(data?.restaurants ?? [])].sort((a, b) => Number(b.is_open) - Number(a.is_open));
  return <div className="page">
    <input className="search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search dishes and restaurants in ${city}`} aria-label="Search dishes and restaurants" maxLength={100} />
    <div className="cuisines">{CUISINES.map((c) => <button key={c} aria-pressed={cuisine === c} onClick={() => { setCuisine(cuisine === c ? "" : c); setQuery(""); }}><Art cuisine={c} size={60} />{c}</button>)}</div>
    <div className="filters">
      {[["veg", "Veg only"], ["cheap", "Under ₹200"], ["fast", "Within 30 min"], ["top", "Rated 4+"]].map(([k, l]) =>
        <button key={k} className="ghost" aria-pressed={!!on[k]} onClick={() => setOn({ ...on, [k]: !on[k] })}>{l}</button>)}
      <label>Sort by <select value={sort} onChange={(e) => setSort(e.target.value)}><option value="rating">Rating</option><option value="price">Price</option><option value="eta">Delivery time</option></select></label>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {!data && !error && <p className="muted wait">Finding food near you</p>}
    {data && !list.length && <p className="muted">{data.explanation} Try removing a filter.</p>}
    <div className="grid">{list.map((r) => <button key={r.restaurant_id} className={`place ${r.is_open ? "" : "shut"}`} onClick={() => setOpen(r.restaurant_id)}>
      <span className="plates">{r.matching_dishes.map((d) => <Art key={d.dish_id} name={d.name} size={76} />)}</span>
      <strong>{r.name}</strong>
      <span className="muted small">{r.cuisine}, {r.distance_km} km away</span>
      <span className="facts small"><b className="rate">★ {r.rating}</b>{r.is_open ? <><span>{Math.min(...r.matching_dishes.map((d) => d.eta_minutes))} min</span><span>from ₹{Math.min(...r.matching_dishes.map((d) => d.price))}</span></> : <span className="error">Closed now</span>}</span>
    </button>)}</div>
  </div>;
}

function MenuView({ id, shop, back }: { id: string; shop: Shop; back: () => void }) {
  const [data, setData] = useState<Menu | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { void api<Menu>(`/api/restaurants/${id}`).then((r) => { if (r.ok) setData(r.data); else setError(r.message); }); }, [id]);
  if (!data) return <div className="page"><button className="link" onClick={back}>All restaurants</button><p className={error ? "error" : "muted wait"}>{error || "Opening the menu"}</p></div>;

  const r = data.restaurant;
  const groups = (dishes: MenuDish[]) => Object.entries(Object.groupBy(dishes, (d) => d.name.replace(/\s*\(.*\)/, ""))) as [string, MenuDish[]][];
  const yours = groups(data.dishes.filter((d) => d.can_order)), others = groups(data.dishes.filter((d) => !d.can_order));
  return <div className="page">
    <button className="link" onClick={back}>All restaurants</button>
    <div className="title"><Art cuisine={r.cuisine} size={96} /><div><h2>{r.name}</h2>
      <p className="muted">{r.cuisine}, rated {r.rating}, {r.distance_km} km away, open {r.open_hours}</p>
      {r.is_open && <button className="ghost" onClick={() => shop.share(r.restaurant_id)}>Order with friends</button>}</div></div>
    {!r.is_open && <p className="notice">Closed right now, so you can look but not order.</p>}
    {!yours.length && <p>Nothing on this menu suits your diet and allergies.</p>}
    {yours.map(([name, dishes]) => <section className="dish" key={name}><Art name={name} size={84} /><div>
      <h3><Veg type={dishes[0].veg_type} />{name}</h3>
      <p className="muted small">{dishes[0].allergens.length ? `Contains ${dishes[0].allergens.join(", ").replace(/_/g, " ")}` : "No listed allergens"}</p>
      {dishes.sort((a, b) => a.price - b.price).map((d) => <div className="variant" key={d.dish_id}>
        <span>{/\((.*)\)/.exec(d.name)?.[1] ?? "Classic"} <span className="muted small">★ {d.rating}, spice {d.spice_level}/5, {d.eta_minutes} min</span></span>
        <b>₹{d.price}</b>{r.is_open && <Stepper dishId={d.dish_id} name={d.name} shop={shop} />}</div>)}
    </div></section>)}
    {others.length > 0 && <details className="blocked"><summary>{others.length} dishes hidden because of your profile</summary>
      <ul>{others.map(([name, d]) => <li key={name}><Veg type={d[0].veg_type} />{name}: {d[0].blocked_because.join(", ")}</li>)}</ul></details>}
  </div>;
}

/* ---------- Checkout: the same preview and confirmation id that Genie uses ---------- */
export function Checkout({ onPlaced, close }: { onPlaced: (o: Order) => void; close: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [again, setAgain] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setError(""); setAgain(null);
    const r = await api<Preview>("/api/orders/preview", "POST");
    if (r.ok) { setPreview(r.data); setConfirmation(r.data.confirmation_id); } else setError(r.message);
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function place() {
    setBusy(true);
    const r = await api<Order>("/api/orders", "POST", { confirmation_id: confirmation });
    setBusy(false);
    if (r.ok) return onPlaced(r.data);
    if (r.code === "NEEDS_SECOND_CONFIRMATION") { setConfirmation(String(r.data!.second_confirmation_id)); setAgain(r.data!.reasons as string[]); return; }
    setPreview(null); setError(r.message);
  }
  return <>
    <h2>{again ? "Are you sure?" : "Check your order"}</h2>
    {error && <><p className="error" role="alert">{error}</p><div className="choices"><button className="btn" onClick={load}>Check again</button><button className="ghost" onClick={close}>Close</button></div></>}
    {!preview && !error && <p className="muted wait">Checking your cart</p>}
    {preview && <>
      {again ? <p className="notice">₹{preview.total} is {again.join(" and ")}. Confirm once more to place the order.</p> : <>
        <p className="muted" style={{ margin: 0 }}>{preview.cart.restaurant!.name}</p>
        {preview.cart.items.map((i) => <div className="item" key={i.dish_id}><span>{i.quantity} × {i.name}</span><span>₹{i.line_total}</span></div>)}
        <div className="sum"><span>Total</span><span>₹{preview.total}</span></div>
        <p>About {preview.eta_minutes} min to {preview.delivery_address}.</p>
        {preview.limit_reasons.length > 0 && <p className="notice">This is {preview.limit_reasons.join(" and ")}.</p>}
        {preview.warning && <p className="notice">{preview.warning}</p>}</>}
      <div className="choices"><button className="btn" disabled={busy} onClick={place}>{again ? `Yes, spend ₹${preview.total}` : "Place order"}</button><button className="ghost" onClick={close}>Keep editing</button></div>
    </>}
  </>;
}

/* ---------- Past orders ---------- */
export function Orders({ current, reorder }: { current: Order | null; reorder: (o: Order) => void }) {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState("");
  const key = current ? current.order_id + current.status : "";
  useEffect(() => { void api<{ orders: Order[] }>("/api/orders").then((r) => { if (r.ok) setOrders(r.data.orders); else setError(r.message); }); }, [key]);
  return <div className="page"><h2>Your orders</h2>
    {error && <p className="error" role="alert">{error}</p>}
    {!orders && !error && <p className="muted wait">Loading</p>}
    {orders?.length === 0 && <p className="muted">No orders yet. Browse the restaurants or ask Genie to pick something.</p>}
    {orders?.map((o) => <section className="dish" key={o.order_id}><Art name={o.items[0].name} size={84} /><div>
      <h3>{o.restaurant.name}</h3>
      <p>{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p>
      <p className="muted small">{new Date(o.history[0].at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}, {o.order_id}, {o.status.toLowerCase().replace(/_/g, " ")}</p>
      <div className="variant"><span><b>₹{o.total}</b></span><button className="ghost" onClick={() => reorder(o)}>Order again</button></div>
    </div></section>)}
  </div>;
}
