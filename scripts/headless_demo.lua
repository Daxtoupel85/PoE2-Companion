-- Demo : charge le moteur PoB PoE2 sans interface et compare deux variantes de build.
-- A lancer depuis engine/src (voir run-headless.sh).

-- Certains fichiers commencent par une ligne "#@" (directive SimpleGraphic) : on la retire au chargement.
local function strip(path)
  local f = assert(io.open(path, "rb"))
  local s = f:read("*a")
  f:close()
  return (s:gsub("^#[^\n]*", ""))
end
function loadfile(path) return loadstring(strip(path), "@" .. path) end
function dofile(path) return assert(loadfile(path))() end

dofile("HeadlessWrapper.lua")

local function stats(label)
  runCallback("OnFrame")
  local o = build.calcsTab.mainOutput
  print(string.format("%-34s DPS=%.1f  Life=%s  Crit=%.2f%%  CritMulti=%.2f",
    label, o.TotalDPS or o.CombinedDPS or 0, tostring(o.Life), o.CritChance or 0, o.CritMultiplier or 0))
end

local function variant(label, itemText)
  newBuild()
  build.itemsTab:CreateDisplayItemFromRaw(itemText)
  build.itemsTab:AddDisplayItem()
  build.skillsTab:PasteSocketGroup("Fireball 20/0  1")
  build.mainSocketGroup = 1
  stats(label)
end

variant("A : Fireball, baton de base", "New Item\nRazor Quarterstaff")
variant("B : baton +80% degats des sorts", "New Item\nRazor Quarterstaff\n+50% to Critical Damage Bonus\n80% increased Spell Damage")
