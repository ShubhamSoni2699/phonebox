# Project pages

Open **Settings › General › Projects** on the computer running the PhoneBox agent. Enter a service address and key, use **Test connection**, add the page you want, and save. The regular page template picker can also add these pages. Each template includes a landscape and an upright layout. Choose **Studio** under Display › Theme and under Appearance to use the Studio look across the panel.

| Page | Connection and key | What the page shows |
|---|---|---|
| Track-IT Stocks and Track-IT Cash | Use the prefilled Data API address. Create a Track-IT developer API key scoped to **stocks** and **cash**. | Portfolio value, returns and holdings on Stocks. Spending, categories, transactions and balances on Cash. |
| AI dev platform | Enter the pilot dashboard address and its dashboard token. | Project modes, pending decisions, running jobs, queue, shipped work and subscription usage. |
| Cadence | Enter the MCP address ending in `/mcp`. On the Cadence host, create a read key with `cadence token create --name "PhoneBox" --access read`. | Focus, today’s plan, agenda, goals and check-in scores. |
| It’s a Plan | Enter the API base address ending in `/api`. Create a key in Account settings › API keys. | Your open issues, active cycle, unread notifications and upcoming initiatives. |
| Home Assistant | Set up the existing Home Assistant connection under General using a dedicated non-admin user and its long-lived access token. Add the Home Assistant page, then pick the entities in each widget under Pages. Climate and Attention use an HTTPS address or an HTTP address on the agent’s computer. | Selected people, climate, media, lights and sensors, plus updates, batteries, unavailable devices and backups. The template’s controls are off. |
| Export Invoice | Use the prefilled API address and a live key scoped to **Read reports**. The page starts disabled. Turn it on under Pages when you want to see it. | Invoicing, receivables, ageing and recent invoices. The financial year starts on 1 April. Current reports show due-date buckets. Older reports show invoice age and label the older balance as **Over 30 days**. |

If Home Assistant uses a `.ts.net` address, Settings suggests the same host on ports 8443, 8452 and 8450 for AI dev platform, Cadence and It’s a Plan respectively. The project clients accept HTTPS and HTTP to the agent’s own computer. Add or clear keys on the computer. Track-IT supplies its key expiry. For Cadence, It’s a Plan and Export Invoice, enter the date under **Key ends**. The panel flags an expiry within 14 days.

The panel asks for a project snapshot while its page is on screen. The agent keeps reading while a request is recent and the page is enabled. If the service or agent goes offline, the last successful view stays visible with its time. It refreshes automatically after the connection returns.

Track-IT and Export Invoice hide amounts on screen. Tap the eye to reveal amounts for ten minutes. The amounts hide again when the panel goes idle or switches to the night screen. Percentages stay visible.
