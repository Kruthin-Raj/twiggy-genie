/** Idempotent, so it runs safely on every cold start. */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS restaurants (
  id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine text NOT NULL, description text NOT NULL,
  lat float8 NOT NULL, lng float8 NOT NULL, rating float8 NOT NULL, open_hours text NOT NULL,
  is_open boolean NOT NULL, price_band int NOT NULL
);
CREATE TABLE IF NOT EXISTS dishes (
  id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES restaurants(id), name text NOT NULL,
  veg_type text NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')), jain_friendly boolean NOT NULL,
  spice_level int NOT NULL, allergens jsonb NOT NULL DEFAULT '[]', price int NOT NULL CHECK (price > 0),
  prep_minutes int NOT NULL, rating float8 NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes(restaurant_id);
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY, email text UNIQUE, password_hash text, name text NOT NULL,
  diet text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')), allergens jsonb NOT NULL DEFAULT '[]',
  city text NOT NULL, address text NOT NULL, lat float8 NOT NULL, lng float8 NOT NULL,
  budget int NOT NULL CHECK (budget > 0), is_eval boolean NOT NULL DEFAULT false,
  failed_logins int NOT NULL DEFAULT 0, locked_until timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tokens (
  token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('session','mcp')), expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS carts (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, restaurant_id text REFERENCES restaurants(id)
);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id uuid NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE, dish_id text NOT NULL REFERENCES dishes(id),
  quantity int NOT NULL CHECK (quantity BETWEEN 1 AND 20), PRIMARY KEY (user_id, dish_id)
);
CREATE TABLE IF NOT EXISTS confirmations (
  id text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, cart_hash text NOT NULL,
  reasons jsonb NOT NULL DEFAULT '[]', stage int NOT NULL DEFAULT 1, expires_at timestamptz NOT NULL,
  used_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  confirmation_id text NOT NULL UNIQUE, restaurant_id text NOT NULL REFERENCES restaurants(id),
  total int NOT NULL, eta_minutes int NOT NULL, address text NOT NULL, sim_speed float8 NOT NULL,
  placed_at timestamptz NOT NULL DEFAULT now(), cancelled_at timestamptz
);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, placed_at DESC);
CREATE TABLE IF NOT EXISTS order_items (
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE, dish_id text NOT NULL REFERENCES dishes(id),
  name text NOT NULL, unit_price int NOT NULL, quantity int NOT NULL, PRIMARY KEY (order_id, dish_id)
);
CREATE TABLE IF NOT EXISTS group_orders (
  id text PRIMARY KEY, host_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text NOT NULL REFERENCES restaurants(id), expires_at timestamptz NOT NULL, closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS group_orders_host ON group_orders(host_id);
CREATE TABLE IF NOT EXISTS group_items (
  id bigserial PRIMARY KEY, group_id text NOT NULL REFERENCES group_orders(id) ON DELETE CASCADE,
  guest_name text NOT NULL, dish_id text NOT NULL REFERENCES dishes(id)
);
CREATE INDEX IF NOT EXISTS group_items_group ON group_items(group_id);
CREATE TABLE IF NOT EXISTS messages (
  id bigserial PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user','assistant')), content text NOT NULL,
  meta jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_user ON messages(user_id, id);
`;
