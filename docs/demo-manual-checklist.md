# /demo manual checklist (keyboard and persistence)

Run `npm run dev` and open http://localhost:8787/demo in a desktop browser.
Automated tests cover server output only; these steps cover the browser script.

## Keyboard
- [ ] Tab reaches the "Language" picker, and the focus ring is visible.
- [ ] Arrow keys (or Alt+Down) open the list; Enter selects an option; Escape closes it.
- [ ] Choosing a language updates the heading, the page title, and `<html lang>`
      (check in devtools), and the status line is announced by a screen reader.
- [ ] Tab reaches the share link; Enter opens it in a new load.

## Persistence
- [ ] Pick Japanese. The URL becomes `/demo?lang=ja`. Reload: still Japanese.
- [ ] Open `/demo` with no `lang` (after clearing the URL): saved Japanese is applied.
- [ ] Open `/demo?lang=fr` while Japanese is saved: French wins, and saved is unchanged.
- [ ] Pick Auto: `lang` leaves the URL, the saved choice is cleared, and the page
      reloads using Accept-Language. Reload again: still Auto.
- [ ] `/demo?lang=ko` (unsupported) falls back to Accept-Language, or to saved if set.

## Unavailable storage
- [ ] In a private window with storage blocked (or devtools "Disable storage"),
      picking a language still updates the page and the URL; reloading uses the URL or
      Accept-Language, and nothing throws in the console.

## Sharing
- [ ] Copy the share link in a fresh profile: it opens in the selected language,
      even when Accept-Language prefers another language.
