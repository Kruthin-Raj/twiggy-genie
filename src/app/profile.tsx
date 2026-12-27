"use client";
import { useState, type FormEvent } from "react";
import { Art } from "./art";
import { api } from "./client";
import type { User } from "../lib/types";

const DIETS = [["veg", "Vegetarian"], ["eggetarian", "Eggetarian"], ["jain", "Jain"], ["nonveg", "Non-vegetarian"]] as const;
const ALLERGENS = [["dairy", "Dairy"], ["gluten", "Gluten"], ["soy", "Soy"], ["peanut", "Peanut"], ["tree_nut", "Tree nuts"], ["egg", "Egg"], ["shellfish", "Shellfish"], ["fish", "Fish"]] as const;
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
export interface Profile { name: string; diet: string; allergens: string[]; city: string; address: string; budget: number; lat?: number; lng?: number }

function read(form: HTMLFormElement, at?: { lat: number; lng: number }): Profile {
  const f = new FormData(form);
  return {
    name: String(f.get("name")), diet: String(f.get("diet")), allergens: f.getAll("allergens").map(String), city: String(f.get("city")),
    address: String(f.get("address")), budget: Number(f.get("budget")), ...at };
}

function ProfileFields({ user, at, setAt }: { user?: User; at?: { lat: number; lng: number }; setAt: (a: { lat: number; lng: number }) => void }) {
  const [note, setNote] = useState("");
  const locate = () => navigator.geolocation?.getCurrentPosition(
    (p) => { setAt({ lat: p.coords.latitude, lng: p.coords.longitude }); setNote("Location saved. Delivery times now start from here."); },
    () => setNote("Location is blocked, so delivery times are measured from the city centre."));
  return <>
    <label>Name<input name="name" required maxLength={60} defaultValue={user?.name} autoComplete="given-name" /></label>
    <div className="two">
      <label>Diet<select name="diet" defaultValue={user?.diet ?? "veg"}>{DIETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label>Usual budget (₹)<input name="budget" type="number" min={50} max={100000} required defaultValue={user?.budget ?? 500} /></label>
    </div>
    <fieldset><legend>Allergies: Genie will never add these</legend><div className="checks">
      {ALLERGENS.map(([v, l]) => <label key={v}><input type="checkbox" name="allergens" value={v} defaultChecked={user?.allergens.includes(v)} />{l}</label>)}
    </div></fieldset>
    <div className="two">
      <label>City<select name="city" defaultValue={user?.city ?? "Bengaluru"}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
      <label>Delivery address<input name="address" maxLength={200} defaultValue={user?.address} placeholder="Flat, street, area" autoComplete="street-address" /></label>
    </div>
    <p className="small muted" style={{ margin: 0 }}><button type="button" className="link" onClick={locate}>{at ? "Update my location" : "Use my location"}</button> for accurate delivery times. {note}</p>
  </>;
}

export function AuthScreen({ onDone }: { onDone: () => void }) {
  const [signup, setSignup] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState<{ lat: number; lng: number }>();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError("");
    const cred = { email: f.get("email"), password: f.get("password") };
    const r = await api("/api/auth", "POST", signup ? { action: "signup", ...cred, profile: read(e.currentTarget, at) } : { action: "login", ...cred });
    setBusy(false);
    if (r.ok) onDone(); else setError(r.message);
  }
  return <main className="auth">
    <section className="pitch">
      <div className="plates">{["Masala Dosa", "Hyderabadi Chicken Biryani", "Veg Manchurian", "Pani Puri", "Quinoa Salad"].map((n) => <Art key={n} name={n} size={104} />)}</div>
      <h1>Say what you're craving.</h1>
      <p>Genie finds it, checks it against your diet and allergies, and orders only when you say yes. Prefer to choose yourself? Browse every menu too.</p>
      <blockquote>Something spicy under ₹300 in 40 minutes, no peanuts</blockquote>
    </section>
    <section className="panel">
      <h2 style={{ fontSize: 28 }}>{signup ? "Create your account" : "Log in"}</h2>
      <form className="fields" onSubmit={submit}>
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={signup ? 8 : 1} autoComplete={signup ? "new-password" : "current-password"} /></label>
        {signup && <ProfileFields at={at} setAt={setAt} />}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn" disabled={busy}>{signup ? "Create account" : "Log in"}</button>
      </form>
      <p style={{ margin: 0 }}>{signup ? "Already have an account? " : "New to Twiggy? "}
        <button className="link" onClick={() => { setSignup(!signup); setError(""); }}>{signup ? "Log in" : "Create an account"}</button></p>
    </section>
  </main>;
}

export function ProfileForm({ user, onSaved, onLogout }: { user: User; onSaved: () => void; onLogout: () => void }) {
  const [error, setError] = useState("");
  const [at, setAt] = useState<{ lat: number; lng: number } | undefined>({ lat: user.lat, lng: user.lng });
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const r = await api("/api/profile", "PUT", read(e.currentTarget, at));
    if (r.ok) onSaved(); else setError(r.message);
  }
  return <form className="fields" onSubmit={submit}>
    <ProfileFields user={user} at={at} setAt={setAt} />
    {error && <p className="error" role="alert">{error}</p>}
    <div className="choices"><button className="btn">Save profile</button><button type="button" className="ghost" onClick={onLogout}>Log out</button></div>
  </form>;
}
