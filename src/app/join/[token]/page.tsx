"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Art } from "../../art";
import { api } from "../../client";
import { Veg } from "../../shop";
import type { GuestView } from "../../../lib/group";

export default function Join() {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<GuestView | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [ended, setEnded] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    const r = await api<GuestView>(`/api/join/${token}`);
    if (r.ok) { setData(r.data); setEnded(""); } else if (r.status === 404) setEnded(r.message); else setNote(r.message);
  }, [token]);
  useEffect(() => { void load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, [load]);

  async function add(dish_id: string, dish: string) {
    if (!name.trim()) { setNote("Enter your name first, so your friend knows who added what."); document.getElementById("guest")?.focus(); return; }
    setBusy(dish_id);
    const r = await api<GuestView>(`/api/join/${token}`, "POST", { name, dish_id });
    setBusy("");
    if (r.ok) { setData(r.data); setNote(`Added ${dish}.`); } else setNote(r.message);
  }
  if (ended) return <div className="panel"><h1>This group order has ended</h1><p>{ended}</p></div>;
  if (!data) return <p className="panel wait">Opening the group order</p>;
  return <main className="scroll guest"><div>
    <div className="title"><Art cuisine={data.restaurant.cuisine} size={96} /><div><h2>{data.host} is ordering from {data.restaurant.name}</h2>
      <p className="muted">Add what you'd like. {data.host} checks the cart and places the order.</p></div></div>
    <form className="fields" onSubmit={(e) => e.preventDefault()}><label>Your name<input id="guest" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} autoComplete="given-name" /></label></form>
    <p className={note ? "notice" : ""} role="status">{note}</p>
    {data.items.length > 0 && <section><h3>In the cart</h3>{data.items.map((i) => <div className="item" key={i.dish_id}>
      <span>{i.quantity} × {i.name}{i.added_by.length > 0 && <span className="muted small"> added by {i.added_by.join(", ")}</span>}</span><span>₹{i.line_total}</span></div>)}</section>}
    {data.dishes.map((d) => <section className="dish" key={d.dish_id}><Art name={d.name} size={64} /><div className="variant">
      <span><b><Veg type={d.veg_type} />{d.name}</b><br /><span className="muted small">★ {d.rating}, spice {d.spice_level}/5. {d.allergens.length ? `Contains ${d.allergens.join(", ").replace(/_/g, " ")}` : "No listed allergens"}</span></span>
      <b>₹{d.price}</b><button className="btn slim" disabled={busy === d.dish_id} aria-label={`Add ${d.name}`} onClick={() => add(d.dish_id, d.name)}>Add</button></div></section>)}
  </div></main>;
}
