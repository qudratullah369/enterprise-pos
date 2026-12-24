# Enterprise POS

Point of sale for shops: selling, stock with true FIFO cost, purchases, returns, cash registers, several branches, staff roles and reports.

Node.js + Express + Prisma + PostgreSQL · React + Vite · TypeScript

## Start it (Windows)

Needed once: [Node.js 22+](https://nodejs.org) and [PostgreSQL 16+](https://www.postgresql.org/download/windows/).

Double-click **Start POS.bat**. The first start takes a few minutes: it makes its own database inside `.local`, builds the app and opens <http://localhost:4000>. There you name your shop and choose your own email and password. After that:

1. **Settings** – add your staff, branches and tax.
2. **Products** – add products with price, cost and opening stock.
3. **Open Register** – count the cash in the drawer, then sell on **Terminal**.

Keep the window open while selling; Ctrl+C stops the POS. After an update of the code, just start it again.

### Forgotten password

**Admins** get a recovery code when the shop is set up; write it down. **Forgot password?** on the sign-in page then sets a new password without the old one, and shows a new code. Make a code at any time under **Password** (top right).

An admin can also set a new password for any staff member under **Settings**. Without a code and with no admin able to sign in, run this on the computer that has the POS, and type the new password when asked:

```powershell
powershell -ExecutionPolicy Bypass -File .\reset-password.ps1
```

### Other tills on the same network

In `backend/.env` set `HOST=0.0.0.0`, start again, allow Node.js in the Windows firewall for private networks, and open `http://<this computer's address>:4000` on the other tills. Traffic is plain http: use it only inside your own network. USB receipt printers work only on the computer that runs the server, because browsers allow USB on `localhost` or https only.

### Backup

| Command | |
|---|---|
| `.\backup-pos.ps1` | Copy of all data in `.local\backups` |
| `.\backup-pos.ps1 -To E:\` | The same on a USB drive or another folder |
| `.\restore-pos.ps1 -File <copy>` | Replaces all data with a copy (saves the present data first) |

One copy is also made on the first start of each day; the newest 30 are kept. **A copy on the same disk does not help when the disk fails**: regularly make one on another drive. Keep `backend\.env` safe too; it holds the database password.

If Windows refuses to run the scripts, use `powershell -ExecutionPolicy Bypass -File .\backup-pos.ps1`.

## Start it with Docker

```bash
cd docker
cp .env.example .env      # fill in POSTGRES_PASSWORD and JWT_SECRET
docker compose up -d --build
```

Open <http://localhost:8080>. The database is updated by itself on every start.

## Who can do what

| | Admin | Manager | Cashier | Inventory | Accountant |
|---|---|---|---|---|---|
| Sell, return goods, own register | ✓ | ✓ | ✓ | | |
| Change a price, give a discount, void a sale | ✓ | ✓ | | | |
| Products, stock, purchases, suppliers | ✓ | ✓ | | ✓ | |
| Reports | ✓ | ✓ | | | ✓ |
| Staff and branches | ✓ | | | | |

Staff with a branch see only that branch. The exact rules are in the `authorize(...)` calls of each `*.routes.ts`.

## Good to know

- **Stock cost is FIFO.** Receiving goods makes a lot with its cost; a sale uses the oldest lots first; a return or void puts the goods back in the same lots. Selling more than is in stock is refused.
- **Tax**: the product's own profile, else its own rate, else the branch's profile.
- **Expected cash** in a register = opening cash + cash sales − cash given back.
- **Offline**: when the server cannot be reached, the terminal goes on selling from its saved product list, and sends the sales once the server is back, each exactly once. The page itself must already be open. A waiting sale the server refuses (for example sold out meanwhile) stays in the list behind the Online/Offline button.
- **Receipt printer**: *Print* uses any printer of the computer. For a network thermal printer set `PRINTER_HOST` in `backend/.env`.
- **Not included**: selling on credit (udhaar ledger), currency conversion between branches.

## Development

```bash
cd backend && npm ci && cp .env.example .env   # fill in; set NODE_ENV=development
npx prisma generate && npx prisma migrate deploy
npm run dev                                    # :4000
cd ../frontend && npm ci && npm run dev        # :5173, passes /api on to :4000
```

`npm run prisma:seed` in `backend` adds **demo** data with public passwords (`admin@pos.local` / `admin123`, `cashier@pos.local` / `cashier123`). Use it only in a database for trying things out.

| Test | Command | Needs |
|---|---|---|
| Rules and money | `backend`: `npm test` | – |
| Services on a real database | `backend`: `npm run test:integration` | PostgreSQL; uses `pos_enterprise_test` only |
| A whole shop day in a browser | `e2e`: `npm ci`, then `npm test` | both parts built; `npx playwright install chromium`, or `PW_CHANNEL=msedge` |

GitHub Actions runs all of them and starts the Docker version on every push.
