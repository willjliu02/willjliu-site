# willjliu-site

Personal site (Hugo), built for a custom domain at the site root (no repository subpath).

## Local

```bash
hugo server
```

Open `http://localhost:1313/`.

## Deploy

1. In the repo **Settings → Pages**, set **Source** to **GitHub Actions**.
2. Push to `main`; the workflow in `.github/workflows/hugo.yaml` builds and deploys.

Production URLs come from `baseURL` in `hugo.yaml`, not from the GitHub Pages project path.

### Custom domain

When the hostname is ready:

1. Set `baseURL` in `hugo.yaml` to `https://<your-domain>/` (host only, no path).
2. Add `static/CNAME` containing that hostname on a single line (served at the site root).
3. In **Settings → Pages**, set the same custom domain.

## Adding pages

### Project write-ups

- Add `content/projects/<slug>.md` with front matter at least `title` and `date`.
- The page is published at `/projects/<slug>/`.
- Use fenced `mermaid` blocks for diagrams.
- No menu edit is required; projects are listed automatically (see below).

### New top-level sections

1. Add content:
   - Single page: `content/<name>.md` (like `content/resume.md`), or
   - Section with index: `content/<name>/_index.md`.
2. Register it in `hugo.yaml` under `menus.main`: `identifier`, `name`, `pageRef`, `weight`, and `params.rail` (one-letter mark on the side rail). The shell nav in `layouts/partials/shell-nav.html` reads this menu.
3. **Home scroll:** Each non-`home` menu entry automatically gets a matching frame on the home page (`layouts/index.html`), using that page’s title and markdown body. The projects frame also shows the three newest project cards; the resume frame embeds the default PDF when you scroll to it (see `data/resumes.yaml` below).

### Home biography (not a public URL)

Edit `content/biography.md` for the first home frame: optional `kicker` and `title` in front matter, body markdown below. It is not published at `/biography/` (`build.render: never`).

## Which project pages are shown

| Place | Rule |
|-------|------|
| `/projects/` | All pages in `content/projects/` except the section `_index`. Shown as scaled preview cards in `layouts/_default/list.html` with `.Pages.ByDate.Reverse` (newest `date` first); very narrow viewports fall back to title links. |
| Home “Projects” frame | Same section, but only the **three** newest (`layouts/index.html`: `first 3`), shown as the same preview cards as `/projects/`. Change that number in the template to show more or fewer. |
| Drafts | Set `draft: true` in front matter; omitted from normal builds (`hugo` / `hugo server` without `-D`). |

There is no “featured” flag; visibility is by section membership and sort order.

## Links and site information

| What | Where |
|------|--------|
| Nav labels and internal paths | `hugo.yaml` → `menus.main` |
| GitHub and LinkedIn (nav + home GitHub button) | `hugo.yaml` → `params.githubURL`, `params.linkedinURL` |
| Shell prompt (`~/willjliu`) | `hugo.yaml` → `params.prompt` |
| HTML meta description | `hugo.yaml` → `params.description` |
| Email | `hugo.yaml` → `params.email` (stored for your reference; not rendered on the site today) |
| Home biography (headline, kicker, intro) | `content/biography.md` |
| Projects section title and intro | `content/projects/_index.md` |
| Resume page title and intro | `content/resume.md` |
| Project title and body | Each file under `content/projects/*.md` |
| Resume PDF files | `static/resume/` |
| Resume versions | `data/resumes.yaml` → `resumes` list: each entry needs `label` and `file` (PDF under `static/resume/`). Optional `default: true` on **at most one** entry picks that PDF on `/resume/` and in the home resume frame; if none is set, the first entry is used. |