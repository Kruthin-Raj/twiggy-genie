"use client";
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, readEvents, type AppState } from "./client";
import { Art } from "./art";
import { ProfileForm } from "./profile";
import { Browse, Checkout, Orders, Stepper, Veg, type Shop } from "./shop";
import type { DishOption, GenieEvent, Message, TraceStep } from "../agent/types";
import type { Cart } from "../lib/cart";
import type { HostView } from "../lib/group";
import type { Order } from "../lib/orders";
import type { Weather } from "../lib/weather";

const STAGES = [["PLACED", "Order placed"], ["ACCEPTED", "Restaurant accepted"], ["PREPARING", "Being prepared"], ["OUT_FOR_DELIVERY", "Out for delivery"], ["DELIVERED", "Delivered"]] as const;
const NEWS: Record<string, string> = {
  ACCEPTED: "accepted your order.", PREPARING: "is cooking your food.", OUT_FOR_DELIVERY: "handed your food to the rider. It's on the way.", DELIVERED: "order delivered. Enjoy your meal!" };

/** The replies use only bold text and dash lists, so a full Markdown library is not needed. */
function Rich({ text }: { text: string }) {
  const bold = (s: string) => s.split("**").map((part, i) => i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>);
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n").filter((l) => l.trim())) {
    const list = /^\s*[-*] /.test(line);
    if (list && blocks.at(-1)?.list) blocks.at(-1)!.lines.push(line);
    else blocks.push({ list, lines: [line] });
  }
  return <>{blocks.map((b, i) => b.list
    ? <ul key={i}>{b.lines.map((l, j) => <li key={j}>{bold(l.replace(/^\s*[-*] /, ""))}</li>)}</ul>
    : <p key={i}>{bold(b.lines[0])}</p>)}</>;
}

function Trace({ steps, running }: { steps: TraceStep[]; running?: string }) {
  if (!steps.length && !running) return null;
  return <details className="trace" open={!!running || undefined}>
    <summary>{running ? <span className="wait">Using {running}</span> : `Used ${steps.length} tool${steps.length > 1 ? "s" : ""}`}</summary>
    <ol>{steps.map((s, i) => <li key={i} className={s.ok ? "" : "bad"}>
      <b>{s.tool}</b> {Object.entries(s.args).filter(([k]) => k !== "confirmation_id").map(([k, v]) => `${k}: ${v}`).join(", ")} → {s.summary} ({s.ms} ms)
    </li>)}</ol>
  </details>;
}

function ideas(state: AppState, w: Weather | null): string[] {
  const hour = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }).slice(0, 2));
  const sky = w?.raining ? "Pav bhaji, because it's raining" : w && w.temperature >= 32 ? "Something light, it's hot today" : w && w.temperature <= 18 ? "Something hot and spicy for the cold" : null;
  const now = hour < 11 ? "Idli for breakfast" : hour < 16 ? "A light lunch under 300" : hour < 19 ? "Pani puri as an evening snack" : hour < 23 ? "Dinner under 350" : "Something sweet, late night";
  const usual = state.usual[0];
  return [now, ...(sky ? [sky] : []), ...(usual ? [`My usual from ${usual.restaurant}`] : []), "Kuch teekha khilao, under 300", "Surprise me with something new"];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function Chat({ initial, reload }: { initial: AppState; reload: () => void }) {
  const [messages, setMessages] = useState<Message[]>(initial.messages);
  const [cart, setCart] = useState<Cart>(initial.cart);
  const [order, setOrder] = useState<Order | null>(initial.order);
  const [draft, setDraft] = useState("");
  const [live, setLive] = useState<{ text: string; steps: TraceStep[]; running?: string } | null>(null);
  const [listening, setListening] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [dialog, setDialog] = useState<"profile" | "connect" | "checkout" | "replace" | "share" | null>(null);
  const [view, setView] = useState<"browse" | "genie" | "orders">("browse");
  const [pending, setPending] = useState<{ dish_id: string; quantity: number }[]>([]);
  const [notice, setNotice] = useState("");
  const [weather, setWeather] = useState<Weather | null>(null);
  useEffect(() => { void api<{ weather: Weather | null }>("/api/weather").then((r) => { if (r.ok) setWeather(r.data.weather); }); }, [initial.user.city]);
  const [group, setGroup] = useState(initial.group);
  const [copied, setCopied] = useState(false);
  const [cartOpen, setCartOpen] = useState(false); // phones only: the cart is one line until tapped
  const log = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDialogElement>(null);
  const seen = useRef<string>(initial.order ? initial.order.order_id + initial.order.status : "");

  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [messages, live]);
  useEffect(() => { if (dialog) box.current?.showModal(); else box.current?.close(); }, [dialog]);

  const say = useCallback((text: string) => {
    if (!speak || !("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text.replace(/\*\*/g, "").replace(/₹/g, "rupees "));
    u.lang = "en-IN";
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }, [speak]);

  // Status changes are pushed from the server and posted into the chat.
  const orderId = order?.order_id;
  const moving = !!order && order.next_change_ms !== null;
  useEffect(() => {
    if (!orderId || !moving) return;
    const source = new EventSource(`/api/orders/${orderId}/stream`);
    source.onmessage = (e) => {
      const event = JSON.parse(e.data);
      if (event.type === "end") return source.close();
      if (event.type !== "order") return;
      const next: Order = event.order;
      setOrder(next);
      const key = next.order_id + next.status;
      if (seen.current === key) return;
      seen.current = key;
      if (NEWS[next.status]) {
        const text = `**${next.restaurant.name}** ${NEWS[next.status]}`;
        setMessages((m) => [...m, { role: "assistant", content: text, meta: {} }]);
        say(text);
      }
    };
    return () => source.close();
  }, [orderId, moving, say]);

  /** Manual cart changes go through the same rules as Genie's. */
  async function change(method: "POST" | "PATCH", body: { dish_id: string; quantity: number; replace_cart?: boolean }) {
    const r = await api<Cart>("/api/cart", method, body);
    if (r.ok) { setCart(r.data); setNotice(""); return true; }
    if (r.code === "DIFFERENT_RESTAURANT") { setPending([body]); setDialog("replace"); } else setNotice(r.message);
    return false;
  }
  const shop: Shop = {
    cart, add: async (dish_id, quantity = 1) => void (await change("POST", { dish_id, quantity })),
    setQuantity: async (dish_id, quantity) => void (await change("PATCH", { dish_id, quantity })),
    share: async (restaurant_id) => {
      const r = await api<HostView>("/api/group", "POST", { restaurant_id });
      if (r.ok) { setCart(r.data.cart); setGroup(r.data.group); setCopied(false); setNotice(""); setDialog("share"); } else setNotice(r.message);
    },
  };
  async function startOver(items: { dish_id: string; quantity: number }[]) {
    setDialog(null);
    for (const i of cart.items) await change("PATCH", { dish_id: i.dish_id, quantity: 0 });
    for (const i of items) if (!(await change("POST", i))) break;
  }
  // While a link is shared, friends change this cart too.
  const sharing = !!group;
  useEffect(() => {
    if (!sharing) return;
    const timer = setInterval(async () => {
      const r = await api<HostView>("/api/group");
      if (r.ok) { setCart(r.data.cart); setGroup(r.data.group); }
    }, 4000);
    return () => clearInterval(timer);
  }, [sharing]);
  function placed(o: Order) {
    seen.current = `${o.order_id}PLACED`;
    setOrder(o); setCart({ restaurant: null, items: [], total: 0, eta_minutes: null }); setDialog(null);
  }

  async function send(text: string) {
    if (!text.trim() || live) return;
    setView("genie");
    setDraft("");
    setMessages((m) => [...m, { role: "user", content: text, meta: {} }]);
    let reply = "", steps: TraceStep[] = [], meta: Message["meta"] = {};
    setLive({ text: "", steps });
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: text }) });
      if (res.status === 401) return reload();
      if (!res.ok) throw new Error((await res.json()).message);
      await readEvents<GenieEvent>(res, (e) => {
        if (e.type === "text") reply += e.delta;
        if (e.type === "tool_end") steps = [...steps, e.step];
        if (e.type === "cart") setCart(e.cart);
        if (e.type === "order") {
          setOrder(e.order);
          if (e.order.status === "PLACED") { seen.current = `${e.order.order_id}PLACED`; setCart({ restaurant: null, items: [], total: 0, eta_minutes: null }); }
        }
        if (e.type === "done") meta = e.meta;
        if (e.type === "error") reply += e.message;
        setLive({ text: reply, steps, running: e.type === "tool_start" ? e.tool : undefined });
      });
    } catch (e) {
      reply ||= (e as Error).message || "Something went wrong. Please try again.";
    } finally {
      setLive(null);
    }
    setMessages((m) => [...m, { role: "assistant", content: reply, meta: { ...meta, trace: steps } }]);
    say(reply);
  }

  function listen() {
    const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Recognition) return setMessages((m) => [...m, { role: "assistant", content: "Voice input needs Chrome or Edge. You can type instead.", meta: {} }]);
    const r = new Recognition();
    r.lang = "en-IN";
    r.interimResults = true;
    r.onresult = (e: any) => {
      const heard = [...e.results].map((x: any) => x[0].transcript).join("");
      setDraft(heard);
      if (e.results[e.results.length - 1].isFinal) void send(heard);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    setSpeak(true); // someone who talks to Genie probably wants to hear the answer
    setListening(true);
    r.start();
  }

  const last = messages.at(-1);
  const waiting = !live && (last?.meta.confirmation_id || last?.meta.suggest);
  const stage = order ? STAGES.findIndex(([s]) => s === order.status) : -1;

  return <div className="app">
    <header>
      <h1>Twiggy</h1>
      <nav>{([["browse", "Browse"], ["genie", "Ask Genie"], ["orders", "Orders"]] as const).map(([v, l]) =>
        <button key={v} aria-current={view === v ? "page" : undefined} onClick={() => setView(v)}>{l}</button>)}</nav>
      <button className="wide" aria-pressed={speak} onClick={() => { setSpeak(!speak); if (speak) speechSynthesis?.cancel(); }}>{speak ? "Voice on" : "Voice off"}</button>
      <button className="wide" onClick={() => setDialog("connect")}>Connect</button>
      <button onClick={() => setDialog("profile")}>{initial.user.name}</button>
    </header>

    {view !== "genie" && <main className="scroll">
      {notice && <p className="notice" role="alert">{notice} <button className="link" onClick={() => setNotice("")}>Dismiss</button></p>}
      {view === "browse" ? <>
        <button className="ask" onClick={() => setView("genie")}><strong>Can't decide? Ask Genie.</strong><span>Say "something spicy under ₹300, no peanuts" and it does the searching.</span></button>
        <Browse shop={shop} city={initial.user.city} profileKey={JSON.stringify([initial.user.diet, initial.user.allergens, initial.user.city, initial.user.lat])} />
      </> : <Orders current={order} reorder={(o) => { setView("browse"); if (cart.items.length) { setPending(o.items); setDialog("replace"); } else void startOver(o.items); }} />}
    </main>}
    <main className="chat" hidden={view !== "genie"}>
      <div className="log" ref={log} aria-live="polite">
        {!messages.length && !live && <div className="empty">
          <h2>What are you hungry for, {initial.user.name}?</h2>
          <p className="muted">Name a dish, a mood or a budget. I'll skip anything that breaks your diet or allergies.</p>
          <div className="chips">{ideas(initial, weather).map((c) => <button key={c} className="ghost" onClick={() => send(c)}>{c}</button>)}</div>
        </div>}
        {messages.map((m, i) => m.role === "user"
          ? <div key={i} className="me"><p>{m.content}</p></div>
          : <div key={i} className="genie"><Trace steps={m.meta.trace ?? []} /><Rich text={m.content} />
            {i === messages.length - 1 && !live && <Options list={m.meta.options?.filter((d) => m.meta.suggest?.kind !== "dish" || d.dish_id !== m.meta.suggest.dish_id)} shop={shop} />}
            {waiting && i === messages.length - 1 && <div className="choices">
              <button className="btn" onClick={() => send("yes")}>{m.meta.confirmation_id ? "Yes, order it" : "Yes please"}</button>
              <button className="ghost" onClick={() => send("no")}>{m.meta.confirmation_id ? "Not now" : "No thanks"}</button></div>}
          </div>)}
        {live && <div className="genie"><Trace steps={live.steps} running={live.running} />{live.text ? <Rich text={live.text} /> : !live.running && <p className="muted wait">Thinking</p>}</div>}
      </div>
      <form className="composer" onSubmit={(e: FormEvent) => { e.preventDefault(); void send(draft); }}>
        {messages.length > 0 && <button type="button" className="ghost wide" disabled={!!live} onClick={async () => { await api("/api/state", "DELETE"); setMessages([]); }}>New chat</button>}
        <button type="button" className={`ghost ${listening ? "live" : ""}`} onClick={listen} disabled={listening || !!live}>{listening ? "Listening" : "Speak"}</button>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Something spicy under ₹300" aria-label="Message Genie" maxLength={1000} />
        <button className="btn" disabled={!draft.trim() || !!live}>Send</button>
      </form>
    </main>

    <aside className="side">
      <section className={`cart ${cart.items.length ? "" : "none"} ${cartOpen ? "open" : ""}`}>
        <h2>Your cart</h2>
        {cart.items.length ? <>
          <p className="muted small" style={{ margin: 0 }}>{cart.restaurant!.name}</p>
          {cart.items.map((i) => <div className="item" key={i.dish_id}>
            <span><Veg type={i.veg_type} />{i.name}</span><span>₹{i.line_total}</span>
            <span className="small muted">₹{i.unit_price} each, {group?.added_by[i.dish_id] ? `added by ${group.added_by[i.dish_id].join(", ")}` : `spice ${i.spice_level}/5`}</span><Stepper dishId={i.dish_id} name={i.name} shop={shop} /></div>)}
          <div className="sum"><span>Total</span><span>₹{cart.total}</span></div>
          <p className="muted small" style={{ margin: 0 }}>About {cart.eta_minutes} min. Taxes and delivery included.</p>
          <button className="ghost toggle" aria-expanded={cartOpen} onClick={() => setCartOpen(!cartOpen)}>{cartOpen ? "Hide cart" : `Edit cart (${cart.items.reduce((n, i) => n + i.quantity, 0)})`}</button>
          <button className="btn full" disabled={!!live} onClick={() => setDialog("checkout")}>Checkout</button>
        </> : <p className="muted">Empty for now. Add dishes from a menu, or let Genie pick.</p>}
      </section>
      {group ? <section><h2>Ordering with friends</h2>
        <p className="small muted" style={{ margin: "0 0 10px" }}>Friends with the link can add dishes from {group.restaurant}. Only you can order.</p>
        <div className="choices"><button className="btn slim" onClick={() => setDialog("share")}>Show link</button>
          <button className="ghost" onClick={async () => { const r = await api<HostView>("/api/group", "DELETE"); if (r.ok) setGroup(null); }}>Stop sharing</button></div></section>
        : cart.restaurant && <button className="ghost invite" onClick={() => shop.share(cart.restaurant!.restaurant_id)}>Order with friends</button>}
      {order && <section className={order.next_change_ms === null ? "none" : ""}>
        <h2>{order.status === "CANCELLED" ? "Order cancelled" : order.status === "DELIVERED" ? "Last order" : "On its way"}</h2>
        <p className="muted small" style={{ margin: 0 }}>{order.order_id}, {order.restaurant.name}, ₹{order.total}</p>
        {stage >= 0 && <ol className="stages">{STAGES.map(([s, label], i) => <li key={s} className={i < stage ? "done" : i === stage ? "done now" : ""}>{label}</li>)}</ol>}
        {(stage >= 0 && stage < 3) && <button className="ghost" disabled={!!live} onClick={async () => { const r = await api<Order>(`/api/orders/${order.order_id}/cancel`, "POST"); if (r.ok) setOrder(r.data); else setNotice(r.message); }}>Cancel order</button>}
      </section>}
    </aside>

    <dialog ref={box} onClose={() => setDialog(null)}>
      {dialog === "profile" && <><h2>Your profile</h2><ProfileForm user={initial.user} onSaved={() => { setDialog(null); reload(); }}
        onLogout={async () => { await api("/api/auth", "DELETE"); reload(); }} /></>}
      {dialog === "connect" && <Connect />}
      {dialog === "share" && group && <><h2>Invite your friends</h2><p>Send this link. Friends can add dishes from {group.restaurant} without an account, for the next 2 hours.</p>
        <pre>{`${location.origin}/join/${group.token}`}</pre>
        <p className="small muted">You check the cart and place the order. Dishes that don't suit your diet or allergies are left out, without saying why.</p>
        <div className="choices"><button className="btn" onClick={async () => { await navigator.clipboard.writeText(`${location.origin}/join/${group.token}`); setCopied(true); }}>{copied ? "Copied" : "Copy link"}</button>
          <a className="ghost" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`Add your food to our Twiggy order: ${location.origin}/join/${group.token}`)}`}>Send on WhatsApp</a></div></>}
      {dialog === "checkout" && <Checkout onPlaced={placed} close={() => setDialog(null)} />}
      {dialog === "replace" && <><h2>Start a new cart?</h2><p>Your cart has food from {cart.restaurant?.name}. One order comes from one restaurant, so those dishes will be removed.</p>
        <div className="choices"><button className="btn" onClick={() => startOver(pending)}>Start new cart</button><button className="ghost" onClick={() => setDialog(null)}>Keep my cart</button></div></>}
    </dialog>
  </div>;
}

/** Other matches from Genie's last search, ready to add by hand. */
function Options({ list, shop }: { list?: DishOption[]; shop: Shop }) {
  const rest = (list ?? []).filter((d) => !shop.cart.items.some((i) => i.dish_id === d.dish_id)).slice(0, 3);
  if (!rest.length) return null;
  return <><p className="muted small">Other good matches</p><div className="options">{rest.map((d) => <div key={d.dish_id}>
    <Art name={d.name} size={64} /><div><b><Veg type={d.veg_type} />{d.name}</b><span className="muted small">{d.restaurant}</span>
      <span className="small">₹{d.price}, ★ {d.rating}, {d.eta_minutes} min</span></div><Stepper dishId={d.dish_id} name={d.name} shop={shop} /></div>)}</div></>;
}

function Connect() {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const url = `${location.origin}/mcp`;
  async function create() {
    const r = await api<{ token: string }>("/api/mcp-token", "POST");
    if (r.ok) setToken(r.data.token); else setError(r.message);
  }
  return <>
    <h2>Order from another assistant</h2>
    <p>Twiggy works in any app that supports MCP, such as Claude Desktop or Cursor. Create a token, then paste the settings there.</p>
    {token ? <>
      <pre>{JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)}</pre>
      <p className="small muted">Shown only once. Anyone with it can order as you, so keep it private. A new token replaces this one.</p>
      <button className="btn" onClick={() => navigator.clipboard.writeText(token)}>Copy token</button>
    </> : <button className="btn" onClick={create}>Create token</button>}
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}
