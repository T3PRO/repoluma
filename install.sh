#!/usr/bin/env bash
# Installs the built AppImage as `repoluma` and registers it with the desktop: the app menu, the RepoLuma icon in every
# size, and "Open with" for Markdown, PDF, Word, Excel and CSV, and for SQL, SQLite, JSON, YAML, TOML, XML, Python and
# text files. For the last group the app that opens them today stays the default. RepoLuma was called RepoAtlas in 0.5
# and mdgraph before that: their menu entries and icons are removed, and the `repoatlas` and `mdgraph` commands become
# links to `repoluma`.
set -euo pipefail
cd "$(dirname "$0")"

APP=dist/RepoLuma.AppImage
[ -f "$APP" ] || { echo "No $APP yet. Run: npm run dist" >&2; exit 1; }

BIN="$HOME/.local/bin"
APPS="$HOME/.local/share/applications"
ICONS="$HOME/.local/share/icons/hicolor"
mkdir -p "$BIN" "$APPS"

# Types that RepoLuma offers to open without becoming their default app.
OFFERED="application/sql text/x-sql application/vnd.sqlite3 application/x-sqlite3 application/json application/x-yaml application/yaml application/toml application/xml text/x-python text/x-python3 text/plain text/x-log"
named() { xdg-mime query default "$1" 2>/dev/null || true; }
opens() { # what a double-click uses (GIO); without an answer, what xdg-mime names
  local app
  app=$(LC_ALL=C gio mime "$1" 2>/dev/null | sed -n '1s/^Default application for .*: //p' || true)
  echo "${app:-$(named "$1")}"
}
declare -A before
for type in $OFFERED; do before[$type]=$(opens "$type"); done

# Replace the binary with a rename, so a RepoLuma that is open right now keeps running until it is closed.
tmp="$BIN/.repoluma.new.$$"
install -m 755 "$APP" "$tmp"
mv -f "$tmp" "$BIN/repoluma"
for icon in build/icons/*x*.png; do
  install -D -m 644 "$icon" "$ICONS/$(basename "$icon" .png)/apps/repoluma.png"
done
cat > "$APPS/repoluma.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=RepoLuma
GenericName=Repository and document explorer
Comment=Explore repositories, documents, SQL and data files: map, skill tree, 3D city, git timeline, data models, document analyzers and an optional AI assistant
Exec=$BIN/repoluma %U
Icon=repoluma
Terminal=false
Categories=Development;Office;
Keywords=git;repository;codebase;markdown;pdf;docx;xlsx;csv;django;sql;sqlite;database;schema;json;yaml;ai;repoatlas;mdgraph;
MimeType=text/markdown;application/pdf;application/vnd.openxmlformats-officedocument.wordprocessingml.document;application/msword;application/vnd.oasis.opendocument.text;application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;application/vnd.ms-excel;application/vnd.oasis.opendocument.spreadsheet;text/csv;text/tab-separated-values;${OFFERED// /;};
StartupWMClass=repoluma
DESKTOP

# Earlier names: one menu entry only, and the old commands still work.
for old in repoatlas mdgraph; do
  if [ -e "$APPS/$old.desktop" ]; then rm -f "$APPS/$old.desktop"; echo "Removed the old $old menu entry."; fi
  rm -f "$ICONS"/*/apps/"$old".png "$ICONS"/scalable/apps/"$old".svg
  if [ -e "$BIN/$old" ] && [ ! -L "$BIN/$old" ]; then rm -f "$BIN/$old"; fi
  ln -sfn "$BIN/repoluma" "$BIN/$old"
done

update-desktop-database "$APPS" 2>/dev/null || true
for type in $OFFERED; do
  was=${before[$type]}
  if [ -n "$was" ] && [ "$was" != repoluma.desktop ] && { [ "$(opens "$type")" = repoluma.desktop ] || [ "$(named "$type")" = repoluma.desktop ]; }; then
    xdg-mime default "$was" "$type" && echo "$type still opens with ${was%.desktop}."
  fi
done
gtk-update-icon-cache -q -t -f "$ICONS" 2>/dev/null || true
echo "Installed RepoLuma. Run 'repoluma', 'repoluma <folder or Git URL>' or 'repoluma <files>', pick RepoLuma from the app menu, or drop files on its window."
echo "'repoatlas' and 'mdgraph' now open RepoLuma too. If RepoAtlas is open now, close it and open RepoLuma: your settings, answers and downloaded repositories move over on its first start."
