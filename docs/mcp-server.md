# MCP Server — Zabir Boutiques Agent API

`mcp/` contains a local **stdio MCP server** that exposes the store's
`/api/v1` agent API as MCP tools, so a local agent (OpenCode, Claude Code,
etc.) can manage the live catalog end to end: products, images, inventory,
orders and settings.

Everything goes through the app's own pipeline — R2 upload, image
compression, inventory Durable Object, audit trail — **never direct D1
SQL**, so agent-created rows are indistinguishable from staff-created ones
and remain fully audited (`audit_log` actor `api_key`, `api_audit_logs`
provider `v1`).

## Tools

| Tool | Scope | Purpose |
|---|---|---|
| `zb_list_products` | products:read | Paginated catalog list, status filter |
| `zb_get_product` | products:read | Product + variants (stock/available) + images |
| `zb_create_product` | products:write | Product + variants + initial stock, atomic |
| `zb_update_product` | products:write | Fields, status, publish/unpublish |
| `zb_upload_product_image` | media:write | Local file → R2 with compression + thumbnail |
| `zb_adjust_stock` | inventory:write | Idempotent stock delta; decreases need a staff approver |
| `zb_list_orders` | orders:read | Read-only order list |
| `zb_get_settings` | settings:read | Delivery charges, COD limits, contact details |

## Setup

1. **Create the API key** in the staff panel: Staff → **API Code** → create
   a key named e.g. `local-agent` with scopes:
   `products:read, products:write, media:write, inventory:write,
   orders:read, settings:read`. The raw `zbk_…` value is shown once —
   copy it.
2. **Build the server** (once):
   ```
   cd mcp && npm install && npm run build
   ```
3. **Register it with your agent.** OpenCode
   (`opencode.json` → `mcp`), Claude Code (`claude mcp add`), or any
   MCP-capable client:
   ```json
   {
     "mcp": {
       "zabir": {
         "type": "local",
         "command": ["node", "D:/Code-Project/zabir-boutiques/mcp/dist/index.js"],
         "environment": {
           "ZB_API_KEY": "zbk_…",
           "ZB_BASE_URL": "https://zabirboutiques.com"
         }
       }
     }
   }
   ```
   Keep the key in the agent config on your machine only — never in the
   repo.
4. **Test:** ask the agent `list the published products` — it should call
   `zb_list_products` and return the live catalog.

## Security model

- Auth: `Authorization: Bearer zbk_…` (or `X-API-Key`); keys are HMAC
  hashed (`PASSWORD_PEPPER`), scoped, revocable, optionally IP-allowlisted,
  and every use is stamped in `api_keys.last_used_at`.
- Rate limits: middleware caps each v1 surface (30–60 req/min).
- No CSRF/Turnstile on `/api/v1` — by design: no cookies are read, and the
  key itself is the bot control.
- **Two-person rule preserved**: a stock decrease via the API still
  requires `approvedByStaffId` — an active staff member with
  `inventory.adjust`.
- Audit: every v1 call is written to `api_audit_logs`; every mutation also
  gets a critical `audit_log` row with actor role `api_key`.

## Typical agent workflow

```
1. zb_create_product  (status: draft, variants with SKU + stock)
2. zb_upload_product_image  (one per image, alt text)
3. zb_update_product  (status: published)
4. zb_list_products   (verify)
```

Inventory corrections later: `zb_adjust_stock` with a reason
(`received`, `correction`, …) and, for decreases, a staff approver id.
