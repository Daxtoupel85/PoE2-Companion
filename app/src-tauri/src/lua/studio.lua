-- Page API for the interface (called from Rust: Engine::studio).
-- Each function receives an argument table (or nil) and returns data that
-- can be serialised to JSON. Arrays are marked with arr() so they stay
-- JSON arrays even when empty.

local S = {}

local function arr(t)
  return setmetatable(t or {}, __arrayMT)
end

local function recalc()
  build.buildFlag = true
  runCallback("OnFrame")
end


---------------------------------------------------------------------------
-- Helpers: PoB colours (^7, ^xRRGGBB) -> CSS, JSON-safe numbers
---------------------------------------------------------------------------

local DIGIT_COLORS = {
  ["0"] = "#000000", ["1"] = "#ff5555", ["2"] = "#55ff55", ["3"] = "#7070ff", ["4"] = "#ffff55",
  ["5"] = "#ff55ff", ["6"] = "#55ffff", ["8"] = "#8a8a8a", ["9"] = "#5a5a5a",
}

local function codeToCss(code)
  if code:sub(1, 2) == "^x" then return "#" .. code:sub(3) end
  return DIGIT_COLORS[code:sub(2, 2)] -- ^7 = default colour (nil)
end

local function strip(s)
  return (tostring(s or ""):gsub("%^x%x%x%x%x%x%x", ""):gsub("%^%d", ""))
end

-- Splits a coloured string into segments { t = text, c = CSS colour or nil }.
local function segs(s)
  s = tostring(s or "")
  local out = arr()
  local color, pos = nil, 1
  while true do
    local a, b = s:find("%^x%x%x%x%x%x%x", pos)
    local c, d = s:find("%^%d", pos)
    if c and (not a or c < a) then a, b = c, d end
    if not a then break end
    if a > pos then out[#out + 1] = { t = s:sub(pos, a - 1), c = color } end
    color = codeToCss(s:sub(a, b))
    pos = b + 1
  end
  if pos <= #s then out[#out + 1] = { t = s:sub(pos), c = color } end
  return out
end

local function firstColor(s)
  local list = segs(s)
  for _, seg in ipairs(list) do
    if seg.t:match("%S") then return seg.c end
  end
  return nil
end

local function colourToCss(c)
  if type(c) == "string" then return codeToCss(c) end
  if type(c) == "table" then
    return string.format("#%02x%02x%02x", math.floor((c[1] or 0) * 255), math.floor((c[2] or 0) * 255), math.floor((c[3] or 0) * 255))
  end
  return nil
end

local function num(v)
  if type(v) ~= "number" or v ~= v or v == math.huge or v == -math.huge then return nil end
  return v
end

local function copyArr(t)
  local out = arr()
  for i, v in ipairs(t or {}) do out[i] = v end
  return out
end

-- Marks a change. PoB's own undo states are not kept (the app has whole-build undo, see S.snapshot): copying every
-- item or skill set on each change would only cost time and memory.
local function undo(tab)
  if tab then tab.modFlag = true end
  build.modFlag = true
end

-- Lines of a PoB Tooltip object -> { segs, size, center } or { sep = true }
local function tooltipLines(tt)
  local out = arr()
  for _, l in ipairs(tt.lines or {}) do
    if l.text then
      local ml = l.modLine
      out[#out + 1] = {
        segs = segs(l.text), size = l.size, center = l.center or nil,
        -- Where an item line comes from, for its background (desecrated) and colour
        src = ml and (ml.fractured and "fractured" or ml.desecrated and "desecrated" or ml.crafted and "crafted") or nil,
      }
    elseif #out > 0 and not out[#out].sep then
      out[#out + 1] = { sep = true }
    end
  end
  if #out > 0 and out[#out].sep then out[#out] = nil end
  return out
end

-- Stat comparison lines (like PoB tooltips: "+12 Total DPS").
local function compareLines(base, out, nodeCount)
  local tt = new("Tooltip"):Tooltip()
  build:AddStatComparesToTooltip(tt, base, out, "#H#", nodeCount)
  local lines = arr()
  for _, l in ipairs(tt.lines or {}) do
    if l.text and l.text ~= "#H#" then
      lines[#lines + 1] = { text = strip(l.text), color = firstColor(l.text) }
    end
  end
  return lines
end

---------------------------------------------------------------------------
-- Overview: PoB's stat column, as is
---------------------------------------------------------------------------

-- Weapon sets. PoB 1.0 has a third one (with "Gain an additional Weapon Set") and keeps the active set as a number
-- (itemSet.weaponSet); older engines only had useSecondWeaponSet. Both are read and written, so either engine works.
local SET_SUFFIX = { "", " Swap", " Set 3" }
local function activeWeaponSet(set)
  set = set or build.itemsTab.activeItemSet
  if not set then return 1 end
  return tonumber(set.weaponSet) or (set.useSecondWeaponSet and 2 or 1)
end
local function setActiveWeaponSet(set, n)
  set.weaponSet = n
  set.useSecondWeaponSet = n == 2
end
local function weaponSetCount()
  local it = build.itemsTab
  if not it.GetWeaponSetCount then return 2 end
  local ok, n = pcall(it.GetWeaponSetCount, it)
  return ok and n or 2
end

local function points()
  local spec = build.spec
  local used, ascUsed, _, _, ws1, ws2, ws3 = spec:CountAllocNodes()
  local out = build.calcsTab.mainOutput or {}
  local maxWs = build.maxWeaponSets or 0
  ws1, ws2, ws3 = ws1 or 0, ws2 or 0, ws3 or 0
  -- PoB's budget is the level 100 one (99 + every quest point). With a level set by hand, count what that level
  -- gives: a point per level after the first, plus the quest points of the acts done by then.
  -- Quest points also give as many weapon set points.
  local max, wsMax = 99 + maxWs, maxWs
  if not build.characterLevelAutoMode and build.acts and build.characterLevel then
    local level = math.max(1, math.min(100, build.characterLevel))
    local quest = 0
    for _, act in ipairs(build.acts) do
      if act.level <= level then quest = math.max(quest, act.questPoints or 0) end
    end
    max = math.min(max, level - 1 + quest)
    wsMax = math.min(wsMax, quest)
  end
  -- A weapon set point is spent once for a node in every set: only the most used set costs points
  local sets = math.max(weaponSetCount(), ws3 > 0 and 3 or 2)
  local shared = ws1 + ws2 + (sets == 3 and ws3 or 0) - math.max(ws1, ws2, sets == 3 and ws3 or 0)
  return {
    used = used - shared,
    max = max + (out.ExtraPoints or 0),
    ascUsed = ascUsed or 0,
    ascMax = 8,
    ws1 = ws1,
    ws2 = ws2,
    ws3 = ws3,
    weaponSets = sets,
    wsMax = wsMax + (out.PassivePointsToWeaponSetPoints or 0),
  }
end

function S.overview()
  local stats = arr()
  for i, row in ipairs(build.controls.statBox.list) do
    if row[1] and row[2] then
      stats[#stats + 1] = {
        index = i,
        label = (strip(row[1]):gsub(":%s*$", "")),
        value = strip(row[2]),
        color = firstColor(row[1]),
        valueColor = firstColor(row[2]),
        breakdown = (row.breakdown or row.modNames) and true or nil,
      }
    elseif row[1] then
      stats[#stats + 1] = { label = (strip(row[1]):gsub(":%s*$", "")), header = true, color = firstColor(row[1]) }
    elseif #stats > 0 and not stats[#stats].sep then
      stats[#stats + 1] = { sep = true }
    end
  end
  if #stats > 0 and stats[#stats].sep then stats[#stats] = nil end
  local warnings = arr()
  for _, w in ipairs(build.controls.warnings.lines or {}) do warnings[#warnings + 1] = strip(w) end
  local spec = build.spec
  local group = build.skillsTab.socketGroupList[build.mainSocketGroup]
  return {
    name = build.buildName or "",
    level = build.characterLevel,
    autoLevel = build.characterLevelAutoMode and true or false,
    className = spec.curClassName,
    ascendancy = (spec.curAscendClassName ~= "None") and spec.curAscendClassName or nil,
    mainSkill = group and strip(group.displayLabel) or nil,
    points = points(),
    stats = stats,
    warnings = warnings,
    weaponSet = activeWeaponSet(),
  }
end

---------------------------------------------------------------------------
-- Breakdown of a stat: PoB's tables and calculation lines
---------------------------------------------------------------------------

local function exportBreakdown(bd)
  local out = arr()
  if not bd.shown then return out end
  for _, sec in ipairs(bd.sectionList or {}) do
    if sec.type == "TEXT" then
      local lines = arr()
      for _, l in ipairs(sec.lines) do lines[#lines + 1] = segs(l) end
      out[#out + 1] = { type = "text", lines = lines }
    elseif sec.type == "TABLE" then
      local cols, rows = arr(), arr()
      for _, c in ipairs(sec.colList) do cols[#cols + 1] = { label = c.label, key = c.key, right = c.right or nil } end
      for _, r in ipairs(sec.rowList) do
        local row = arr()
        for _, c in ipairs(sec.colList) do
          local v = r[c.key]
          row[#row + 1] = segs(v ~= nil and tostring(v) or "")
        end
        rows[#rows + 1] = row
      end
      out[#out + 1] = { type = "table", label = sec.label and strip(sec.label), footer = sec.footer and strip(sec.footer), cols = cols, rows = rows }
    end
  end
  return out
end

local function withBreakdown(envName, displayData, actor)
  local ct = build.calcsTab
  local bd = ct.controls.breakdown
  local prevEnv, prevClear = bd.envName, bd.clearDisplayFunc
  bd.envName = envName
  bd.clearDisplayFunc = function() end
  bd:SetBreakdownData()
  local ok, err = pcall(bd.SetBreakdownData, bd, displayData, true, actor)
  local out = ok and exportBreakdown(bd) or arr()
  bd:SetBreakdownData()
  bd.envName, bd.clearDisplayFunc = prevEnv, prevClear
  if not ok then error(err) end
  return out
end

-- Breakdown of a line of the stat column (index returned by overview).
function S.statBreakdown(a)
  local row = build.controls.statBox.list[a.index]
  if not row or not (row.breakdown or row.modNames) then return arr() end
  local ignored
  if row.ignoredSections then
    ignored = {}
    for _, label in ipairs(row.ignoredSections) do ignored[label] = true end
  end
  local data = build:GetSidebarBreakdown(row.breakdown, row.modNames, ignored, row.actorName)
  return withBreakdown("mainEnv", data, row.actorName)
end

---------------------------------------------------------------------------
-- Passive tree
---------------------------------------------------------------------------

local treeCache = {}

local function r1(v) return math.floor(v * 10 + 0.5) / 10 end

local function arcBetween(a, b, cx, cy, r)
  local t1 = math.atan2(a.y - cy, a.x - cx)
  local t2 = math.atan2(b.y - cy, b.x - cx)
  local d = t2 - t1
  while d > math.pi do d = d - 2 * math.pi end
  while d <= -math.pi do d = d + 2 * math.pi end
  if d < 0 then t1, d = t2, -d end
  return { cx = r1(cx), cy = r1(cy), r = r, a1 = t1, a2 = t1 + d }
end

-- Jewel sockets without a radius ring in PoB: charm sockets, cluster sockets, Sinister (Voices) sockets.
local function radiusless(n)
  return n.name == "Charm Socket" or n.containJewelSocket == true or (n.expansionJewel and n.expansionJewel.size ~= 2)
    or n.noRadius or n.sinister or false
end

-- Static tree data (positions, links, texts, visuals). Cached per version.
-- Visuals are sprite names; "sprites" gives for each one the texture file
-- (PoB's .dds.zst), the layer (1 = first) and the optional rectangle within the layer.
function S.treeData()
  local tree = build.spec.tree
  local ver = build.spec.treeVersion
  if treeCache[ver] then return treeCache[ver] end
  local radii = tree.orbitRadii

  -- Index: sprite name -> location in the textures
  local spriteIndex = {}
  for file, entries in pairs(tree.ddsCoords or {}) do
    -- The "disabled" icon versions have the same names: keep the normal ones.
    if not file:match("^skills%-disabled") then for name, c in pairs(entries) do
      if type(c) == "number" then
        spriteIndex[name] = { file = file, layer = c }
      else
        spriteIndex[name] = { file = file, layer = c[5] or 1, rect = arr({ c[1], c[2], c[3], c[4] }) }
      end
    end end
  end
  -- Trees from 1.0 on: plain .webp sheets, each sprite a rectangle of the image
  for file, entries in pairs(tree.spriteCoords or {}) do
    for name, c in pairs(entries) do
      if type(c) == "table" and c.w then
        spriteIndex[name] = { file = file, layer = 1, rect = arr({ c.x or 0, c.y or 0, c.w, c.h }) }
      end
    end
  end
  local sprites = {}
  local function use(name)
    if name and spriteIndex[name] then sprites[name] = spriteIndex[name]; return name end
    return nil
  end
  local function size(t) return t and t.width or nil end

  local function keep(n)
    return n and type(n.group) == "table" and n.type ~= "OnlyImage" and not n.isProxy
  end
  local nodes, edges, decor, seen = arr(), arr(), arr(), {}
  for id, n in pairs(tree.nodes) do
    if n and type(n.group) == "table" and n.type == "OnlyImage" and n.activeEffectImage then
      decor[#decor + 1] = {
        x = r1(n.x), y = r1(n.y), image = use(n.activeEffectImage), size = size(n.targetSize) or 380,
        asc = n.ascendancyName, unlock = n.unlockConstraint and n.unlockConstraint.nodes and copyArr(n.unlockConstraint.nodes) or nil,
      }
    end
    if keep(n) then
      local unlock
      if n.unlockConstraint and n.unlockConstraint.nodes then unlock = copyArr(n.unlockConstraint.nodes) end
      local ov = n.overlay or {}
      local ts = n.targetSize or {}
      local overlayName
      if n.type == "AscendClassStart" then overlayName = "AscendancyMiddle" end
      nodes[#nodes + 1] = {
        id = id, x = r1(n.x), y = r1(n.y), type = n.type, name = n.dn or "",
        stats = copyArr(n.sd), asc = n.ascendancyName, attr = n.isAttribute or nil,
        unlock = unlock, reminder = n.reminderText and copyArr(n.reminderText) or nil,
        noRadius = (n.type == "Socket" and radiusless(n)) or nil, sinister = n.sinister and true or nil,
        art = {
          icon = use(n.icon), size = ts.width,
          frame = overlayName and { unalloc = use(overlayName), path = use(overlayName), alloc = use(overlayName) }
            or { unalloc = use(ov.unalloc), path = use(ov.path), alloc = use(ov.alloc) },
          frameSize = size(ts.overlay),
          effect = use(n.activeEffectImage), effectSize = size(ts.effect),
        },
      }
      for _, con in ipairs(n.connections or {}) do
        local o = tree.nodes[con.id]
        if keep(o) and con.id ~= id and n.type ~= "ClassStart" and o.type ~= "ClassStart"
          and n.ascendancyName == o.ascendancyName then
          local key = math.min(id, con.id) .. ":" .. math.max(id, con.id)
          if not seen[key] then
            seen[key] = true
            local e = { a = id, b = con.id }
            local orbit = con.orbit or 0
            local r = orbit ~= 0 and radii[math.abs(orbit) + 1]
            if r then
              local dx, dy = o.x - n.x, o.y - n.y
              local dist = math.sqrt(dx * dx + dy * dy)
              if dist > 0 and dist < 2 * r then
                local perp = math.sqrt(r * r - dist * dist / 4) * (orbit > 0 and 1 or -1)
                e.arc = arcBetween(n, o, n.x + dx / 2 + perp * (dy / dist), n.y + dy / 2 - perp * (dx / dist), r)
              end
            elseif orbit == 0 and n.group == o.group then
              local no, oo = n.o or n.orbit, o.o or o.orbit
              if no and no == oo and no > 0 and radii[no + 1] then
                e.arc = arcBetween(n, o, n.group.x, n.group.y, radii[no + 1])
              end
            end
            edges[#edges + 1] = e
          end
        end
      end
    end
  end

  -- Classes, ascendancies and their backgrounds
  local classes = arr()
  for cid, c in pairs(tree.classes) do
    local ascs = arr()
    for aid, asc in pairs(c.classes or {}) do
      if aid ~= 0 then
        ascs[#ascs + 1] = {
          id = aid, name = asc.name, internalId = asc.id,
          replace = asc.replace, replaceBy = asc.replaceBy,
          bg = asc.background and {
            image = use(asc.background.image), x = asc.background.x, y = asc.background.y,
            w = asc.background.width, h = asc.background.height,
          } or nil,
        }
      end
    end
    table.sort(ascs, function(x, y) return x.id < y.id end)
    local bg = c.background
    classes[#classes + 1] = {
      id = cid, name = c.name, ascendancies = ascs, startNode = c.startNodeId,
      bg = bg and {
        image = use(bg.image), x = bg.x, y = bg.y, w = bg.width, h = bg.height,
        activeW = bg.active and bg.active.width, activeH = bg.active and bg.active.height,
        treeW = bg.bg and bg.bg.width, treeH = bg.bg and bg.bg.height,
      } or nil,
    }
  end
  table.sort(classes, function(x, y) return x.id < y.id end)
  use("BGTree"); use("BGTreeActive")
  local data = { version = ver, nodes = nodes, edges = edges, decor = decor, classes = classes, sprites = sprites }
  treeCache[ver] = data
  return data
end

-- Changing tree state: allocated nodes, class, points.
function S.treeState()
  local spec = build.spec
  local alloc, ws1, ws2, ws3 = arr(), arr(), arr(), arr()
  for id, n in pairs(spec.allocNodes) do
    alloc[#alloc + 1] = id
    if n.allocMode == 1 then ws1[#ws1 + 1] = id elseif n.allocMode == 2 then ws2[#ws2 + 1] = id elseif n.allocMode == 3 then ws3[#ws3 + 1] = id end
  end
  local overrides = arr()
  for id in pairs(spec.hashOverrides or {}) do
    local n = spec.nodes[id]
    if n then overrides[#overrides + 1] = { id = id, name = n.dn, stats = copyArr(n.sd) } end
  end
  local granted = arr()
  local env = build.calcsTab.mainEnv
  for id in pairs(env and env.grantedPassives or {}) do granted[#granted + 1] = id end
  -- Jewels socketed in the tree (shown in their socket on the canvas), with their radius ring as PoB draws it
  -- (PassiveTreeView): radius x PassiveTreeJewelDistanceMultiplier, in tree units.
  local D = build.data or data
  local mult = D.gameConstants["PassiveTreeJewelDistanceMultiplier"] or 1
  local jewels, rings = arr(), arr()
  local itemsTab = build.itemsTab
  for nodeId, slot in pairs(itemsTab.sockets or {}) do
    local item = slot.selItemId and slot.selItemId ~= 0 and itemsTab.items[slot.selItemId]
    if item then
      jewels[#jewels + 1] = { node = nodeId, id = slot.selItemId, name = item.title or item.name, baseName = item.baseName, rarity = item.rarity }
      local node = spec.nodes[nodeId]
      if node and item.jewelRadiusIndex and not radiusless(node) then
        local idx = spec:GetJewelRadiusIndex(item)
        local rad = D.jewelRadius[idx]
        if rad then
          local ring = {
            node = nodeId, outer = rad.outer * mult, inner = rad.inner * mult, active = node.alloc and true or false,
            variable = item.jewelRadiusLabel == "Variable" or nil, increased = (idx ~= item.jewelRadiusIndex) or nil,
          }
          local jd = item.jewelData or {}
          if item.title == "From Nothing" and jd.fromNothingKeystones then
            ring.keystones = arr()
            for key in pairs(jd.fromNothingKeystones) do
              local k = spec.tree.keystoneMap[key]
              if k then ring.keystones[#ring.keystones + 1] = k.id end
            end
          end
          local cq = jd.conqueredBy and jd.conqueredBy.conqueror and jd.conqueredBy.conqueror.type
          if cq then ring.conqueror = cq end
          rings[#rings + 1] = ring
        end
      end
    end
  end
  -- Other sources of Intuitive Leap-like allocation (ascendancy nodes): a ring on every allocated keystone
  local leapRings = arr()
  for _, eff in ipairs(spec.intuitiveLeapLikeNodes or {}) do
    local rad = D.jewelRadius[eff.radiusIndex]
    if rad and eff.from == "Keystone" then
      for name, k in pairs(spec.tree.keystoneMap) do
        if k and spec.allocNodes[k.id] and name == k.name and k.x then leapRings[#leapRings + 1] = { node = k.id, outer = rad.outer * mult } end
      end
    end
  end
  -- Every radius, for the preview when hovering a socket
  local radii = arr()
  for i, r in ipairs(D.jewelRadius) do
    radii[i] = { outer = r.outer * mult, inner = r.inner * mult, label = r.label, increased = r.increased or nil, col = (r.col or ""):gsub("^%^x", "#") }
  end
  return {
    alloc = alloc, ws1 = ws1, ws2 = ws2, ws3 = ws3, overrides = overrides, granted = granted, jewels = jewels,
    rings = rings, leapRings = leapRings, radii = radii,
    classId = spec.curClassId, className = spec.curClassName,
    ascId = spec.curAscendClassId or 0,
    ascName = (spec.curAscendClassName ~= "None") and spec.curAscendClassName or nil,
    ascInternal = spec.curAscendClassBaseName,
    points = points(),
    version = spec.treeVersion,
    latestVersion = latestTreeVersion,
  }
end

-- A build made on an older passive tree (patch 0.1, 0.3…) keeps that tree, and PoB calculates on it. Like PoB's
-- "Convert" button: a copy of the tree converted to the current version is added and made active, the old tree
-- stays in the tree list (nodes that no longer exist are dropped from the copy).
function S.convertTree(a)
  local tt = build.treeTab
  if build.spec.treeVersion == latestTreeVersion then return { ok = true } end
  local before = build.spec:CountAllocNodes()
  if a and a.all then tt:ConvertAllToVersion(latestTreeVersion) else tt:ConvertToVersion(latestTreeVersion, false, false) end
  build:SyncLoadouts(true)
  undo(tt)
  recalc()
  return { ok = true, before = before, after = (build.spec:CountAllocNodes()) }
end

-- Node hover: path, dependents and stat gain/loss computed by the engine.
function S.nodeInfo(a)
  local spec = build.spec
  local node = spec.nodes[a.id]
  if not node then error("Unknown node: " .. tostring(a.id)) end
  local calcFunc, base = build.calcsTab:GetMiscCalculator(build)
  local path, removes = arr(), arr()
  local single, whole, leap
  local granted = build.calcsTab.mainEnv.grantedPassives[node.id]
  if granted then
    -- granted by an item (Voices' Sinister sockets…): the engine counts it as allocated, it cannot be removed
    single = compareLines(base, calcFunc({ removeNodes = { [node.id] = true } }))
  elseif node.alloc then
    local set = {}
    for _, d in ipairs(node.depends or {}) do set[d] = true; removes[#removes + 1] = d.id end
    single = compareLines(base, calcFunc({ removeNodes = { [node] = true } }))
    if #removes > 1 then whole = compareLines(base, calcFunc({ removeNodes = set }), #removes) end
  elseif node.path and #(node.intuitiveLeapLikesAffecting or {}) > 0 then
    -- In the radius of an Intuitive Leap-like effect (From Nothing…): PoB allocates the node alone, no path
    leap = true
    path[1] = node.id
    single = compareLines(base, calcFunc({ addNodes = { [node] = true } }))
  elseif node.path then
    local set = {}
    for _, p in ipairs(node.path) do set[p] = true; path[#path + 1] = p.id end
    single = compareLines(base, calcFunc({ addNodes = { [node] = true } }))
    if #path > 1 then whole = compareLines(base, calcFunc({ addNodes = set }), #path) end
  end
  -- Jewel socket: the jewel set in it (same tooltip as in the items)
  local jewel
  local sock = build.itemsTab.sockets and build.itemsTab.sockets[node.id]
  local jewelItem = sock and sock.selItemId and sock.selItemId ~= 0 and build.itemsTab.items[sock.selItemId]
  if jewelItem then
    local okJ, tip = pcall(S.itemTooltip, { id = jewelItem.id })
    if okJ then jewel = { lines = tip.lines } end
  end
  return {
    id = node.id, name = node.dn, type = node.type, stats = copyArr(node.sd), jewel = jewel,
    alloc = node.alloc and true or false, granted = granted and true or false,
    reachable = (node.path ~= nil) or node.alloc or false, leap = leap,
    path = path, removes = removes,
    single = single or arr(), whole = whole,
  }
end

function S.allocNode(a)
  local spec = build.spec
  local node = spec.nodes[a.id]
  if not node then error("Unknown node") end
  if node.alloc then return { ok = true } end
  if not node.path then error("This node is not connected to your tree.") end
  -- What each attribute still lacks for the gear and gems (PoB would give Strength to every attribute node on the path)
  local out = build.calcsTab.mainOutput or {}
  local need = {}
  local class = spec.tree.classes and spec.tree.classes[spec.curClassId] or {}
  for i, k in ipairs({ "Str", "Dex", "Int" }) do
    -- the class's starting attributes break ties (a new build needs nothing yet: follow the class)
    local lean = (class["base_" .. k:lower()] or 0) / 1000
    need[i] = { short = (out["Req" .. k] or 0) - (out[k] or 0), req = (out["Req" .. k] or 0) + lean }
  end
  local before = {}
  for id in pairs(spec.allocNodes) do before[id] = true end
  if a.attr then
    spec.attributeIndex = a.attr
    if node.isAttribute then spec:SwitchAttributeNode(node.id, a.attr) end
  end
  spec.allocMode = a.weaponSet or 0
  local ok, err = pcall(spec.AllocNode, spec, node)
  spec.allocMode = 0
  if not ok then error(err, 0) end
  -- Attribute nodes taken on the way. An attribute picked for this allocation (menu or 1-2-3 keys) goes to the
  -- whole path, as in PoB. Without one, each goes to the attribute that lacks the most, else to the one the build
  -- needs most.
  local switched = false
  local ids = {}
  for id, n in pairs(spec.allocNodes) do
    if not before[id] and n.isAttribute and not a.attr then ids[#ids + 1] = id end
  end
  table.sort(ids)
  for _, id in ipairs(ids) do
    local best = 1
    for i = 2, 3 do
      if need[i].short > need[best].short then best = i end
    end
    if need[best].short <= 0 then
      best = 1
      for i = 2, 3 do
        if need[i].req > need[best].req then best = i end
      end
    end
    local opt = spec.tree.nodes[id].options and spec.tree.nodes[id].options[best]
    local amount = opt and opt.stats and opt.stats[1] and tonumber(opt.stats[1]:match("(%d+)")) or 5
    need[best].short = need[best].short - amount
    spec:SwitchAttributeNode(id, best)
    switched = true
  end
  if switched then spec:BuildAllDependsAndPaths() end
  undo(spec)
  recalc()
  return { ok = true }
end

function S.deallocNode(a)
  local spec = build.spec
  local node = spec.nodes[a.id]
  if not node or not node.alloc then return { ok = true } end
  spec:DeallocNode(node)
  undo(spec)
  recalc()
  return { ok = true }
end

-- Sets the attribute (1 Strength, 2 Dexterity, 3 Intelligence) of an allocated attribute node.
function S.setAttribute(a)
  local spec = build.spec
  spec:SwitchAttributeNode(a.id, a.attr)
  spec:BuildAllDependsAndPaths()
  undo(spec)
  recalc()
  return { ok = true }
end

function S.setClass(a)
  local spec = build.spec
  if not (a.classId and spec.tree.classes[a.classId]) then error("Unknown class: " .. tostring(a.classId)) end
  if a.ascId and a.ascId ~= 0 and not spec.tree.classes[a.classId].classes[a.ascId] then error("Unknown ascendancy: " .. tostring(a.ascId)) end
  if a.classId ~= spec.curClassId then
    local used = spec:CountAllocNodes()
    if used > 0 and not spec:IsClassConnected(a.classId) then
      if not a.reset then return { needsReset = true } end
      spec:ResetNodes()
      if spec.hashOverrides then wipeTable(spec.hashOverrides) end
      spec:BuildAllDependsAndPaths()
    end
    spec:SelectClass(a.classId)
  end
  if a.ascId then spec:SelectAscendClass(a.ascId) end
  undo(spec)
  recalc()
  return { ok = true }
end

function S.resetTree()
  local spec = build.spec
  spec:ResetNodes()
  if spec.hashOverrides then wipeTable(spec.hashOverrides) end
  spec:BuildAllDependsAndPaths()
  undo(spec)
  recalc()
  return { ok = true }
end

function S.setLevel(a)
  if a.auto then
    build.characterLevelAutoMode = true
  else
    build.characterLevelAutoMode = false
    build.characterLevel = math.min(math.max(math.floor(tonumber(a.level) or 1), 1), 100)
  end
  pcall(function() build.controls.characterLevel:SetText(tostring(build.characterLevel)) end)
  build.configTab:BuildModList()
  build.modFlag = true
  recalc()
  return { ok = true }
end

---------------------------------------------------------------------------
-- Configuration (player and enemy states, skill options)
---------------------------------------------------------------------------

function S.config(a)
  local all = a and a.all
  local varList = require("Modules.ConfigOptions")
  local ct = build.configTab
  local set = ct.configSets[ct.activeConfigSetId]
  local input, ph = set.input, set.placeholder
  local sections, section = arr(), nil
  local hidden = 0
  for i, vd in ipairs(varList) do
    if vd.section then
      section = { name = vd.section, col = vd.col, options = arr() }
      sections[#sections + 1] = section
    elseif vd.var and section then
      local c = ct.varControls[vd.var]
      local shown = false
      if c then
        local ok, s = pcall(function()
          local f = c.shown
          if type(f) == "function" then return f(c) end
          return f ~= false
        end)
        shown = ok and s and true or false
      end
      local value = input[vd.var]
      local default = ct:GetDefaultState(vd.var, type(value))
      if (shown or all) and c then
        local tip = c.tooltipText
        if type(tip) == "function" then
          local ok, t = pcall(tip, c)
          tip = ok and t or nil
        end
        local list
        if vd.list then
          list = arr()
          for _, it in ipairs(vd.list) do list[#list + 1] = { val = it.val, label = strip(it.label) } end
          if default == nil and vd.list[vd.defaultIndex or 1] then default = vd.list[vd.defaultIndex or 1].val end
        end
        section.options[#section.options + 1] = {
          index = i, var = vd.var, type = vd.type, label = strip(vd.label or vd.var),
          labelColor = firstColor(vd.label or ""),
          list = list, value = value, placeholder = ph[vd.var], default = default,
          tooltip = type(tip) == "string" and strip(tip) or nil,
          shown = shown,
        }
      elseif not shown then
        hidden = hidden + 1
      end
    end
  end
  local kept = arr()
  for _, s in ipairs(sections) do
    if #s.options > 0 then kept[#kept + 1] = s end
  end
  local sets = arr()
  for _, id in ipairs(ct.configSetOrderList or {}) do
    sets[#sets + 1] = { id = id, title = ct.configSets[id].title or ("Config " .. id) }
  end
  return { sections = kept, hidden = hidden, sets = sets, activeSet = ct.activeConfigSetId }
end

function S.setConfig(a)
  if type(a.var) ~= "string" then error("Missing option name") end
  local ct = build.configTab
  local input = ct.configSets[ct.activeConfigSetId].input
  input[a.var] = a.value
  undo(ct)
  ct:BuildModList()
  recalc()
  pcall(ct.UpdateControls, ct)
  return { ok = true }
end

---------------------------------------------------------------------------
-- Calculations: every section of PoB's Calcs tab, evaluated by the engine
---------------------------------------------------------------------------

function S.calcs()
  local ct = build.calcsTab
  local env = ct.calcsEnv
  local actor = ct.input.showMinion and env.minion or env.player
  local sections = arr()
  for si, sec in ipairs(ct.sectionList) do
    local fmt = formatCalcStr or function(s, ac, col) return sec:FormatStr(s, ac, col) end
    local okSec, enabled = pcall(ct.CheckFlag, ct, sec)
    if okSec and enabled and not sec.hasControls then
      local subs = arr()
      for ssi, sub in ipairs(sec.subSection) do
        local rows = arr()
        for ri, row in ipairs(sub.data) do
          local okRow, rowOn = pcall(ct.CheckFlag, ct, row)
          if okRow and rowOn then
            local cells = arr()
            for ci, col in ipairs(row) do
              local okCol, colOn = pcall(ct.CheckFlag, ct, col)
              if col.format and okCol and colOn then
                local ok, txt = pcall(fmt, col.format, actor, col)
                cells[#cells + 1] = { segs = segs(ok and txt or "?"), ref = si .. ":" .. ssi .. ":" .. ri .. ":" .. ci }
              else
                cells[#cells + 1] = { segs = arr() }
              end
            end
            rows[#rows + 1] = { label = row.label and strip(row.label) or nil, color = row.color and codeToCss(row.color) or nil, cells = cells }
          end
        end
        if #rows > 0 then
          local extra
          if sub.data.extra then
            local ok, t = pcall(fmt, sub.data.extra, actor)
            if ok then extra = strip(t) end
          end
          subs[#subs + 1] = { label = sub.label, extra = extra, collapsed = sub.defaultCollapsed or false, rows = rows }
        end
      end
      if #subs > 0 then
        sections[#sections + 1] = { id = sec.id, group = sec.group, colour = colourToCss(sec.colour), subs = subs }
      end
    end
  end
  -- Choice of the calculated skill and mode (with/without buffs...)
  local skills = arr()
  for i, g in ipairs(build.skillsTab.socketGroupList) do
    skills[#skills + 1] = { index = i, label = strip(g.displayLabel or g.label or ("Group " .. i)) }
  end
  return {
    sections = sections,
    skills = skills,
    skill = ct.input.skill_number or build.mainSocketGroup,
    buffMode = ct.input.misc_buffMode or "EFFECTIVE",
    showMinion = ct.input.showMinion and true or false,
    hasMinion = env.minion ~= nil,
  }
end

function S.setCalcsInput(a)
  if type(a.key) ~= "string" then error("Missing input name") end
  local ct = build.calcsTab
  ct.input[a.key] = a.value
  recalc()
  return { ok = true }
end

function S.calcBreakdown(a)
  if type(a.ref) ~= "string" then error("Missing breakdown reference") end
  local si, ssi, ri, ci = a.ref:match("^(%d+):(%d+):(%d+):(%d+)$")
  local ct = build.calcsTab
  local sec = ct.sectionList[tonumber(si)]
  local sub = sec and sec.subSection and sec.subSection[tonumber(ssi)]
  local row = sub and sub.data and sub.data[tonumber(ri)]
  local col = row and row[tonumber(ci)]
  if not col then return arr() end
  return withBreakdown("calcsEnv", col)
end

-- Raw values for the "Stats" page (visual summary), read from the main output.
local OUT_KEYS = {
  "TotalDPS", "CombinedDPS", "FullDPS", "AverageHit", "AverageDamage", "Speed", "HitChance", "CritChance", "CritMultiplier",
  "TotalDot", "TotalDotDPS", "BleedDPS", "PoisonDPS", "IgniteDPS", "TotalPoisonDPS", "TotalIgniteDPS", "TotalBleedDPS", "WithDotDPS",
  "Life", "LifeUnreserved", "LifeRegenRecovery", "Mana", "ManaUnreserved", "ManaRegenRecovery", "EnergyShield", "EnergyShieldRecoveryCap",
  "EnergyShieldRegenRecovery", "Spirit", "SpiritUnreserved", "Ward",
  "Armour", "Evasion", "EvadeChance", "MeleeEvadeChance", "ProjectileEvadeChance", "PhysicalDamageReduction",
  "DeflectionRating", "DeflectChance", "DeflectEffect",
  "BlockChance", "SpellBlockChance", "EffectiveBlockChance", "EffectiveSpellBlockChance",
  "TotalEHP", "PhysicalMaximumHitTaken", "FireMaximumHitTaken", "ColdMaximumHitTaken", "LightningMaximumHitTaken", "ChaosMaximumHitTaken",
  "FireResist", "ColdResist", "LightningResist", "ChaosResist",
  "FireResistOverCap", "ColdResistOverCap", "LightningResistOverCap", "ChaosResistOverCap",
  "MissingFireResist", "MissingColdResist", "MissingLightningResist", "MissingChaosResist",
  "StunThreshold", "StunAvoidChance", "AilmentThreshold", "EffectiveMovementSpeedMod",
  "Str", "Dex", "Int", "ReqStr", "ReqDex", "ReqInt",
  "ManaCost", "LifeCost", "ESCost",
  "FreezeBuildupAvg", "ElectrocuteBuildupAvg", "HeavyStunBuildupAvg", "PinBuildupAvg",
  "ShockChance", "ShockEffectMod", "ChillEffectMod", "FreezeChance", "IgniteChance", "BleedChance", "PoisonChance",
  "EnemyAilmentThreshold", "CullPercent", "KnockbackChance", "ArmourBreakPerHit",
}
local DMG_TYPES = { "Physical", "Lightning", "Cold", "Fire", "Chaos" }

-- Enemy resistance against the main skill's hits, before and after penetration, as CalcOffence works it out
-- (calcResistForType then calcPenResist: penetration never takes a resistance below 0). Also why the skill
-- cannot shock, when a support or modifier forbids it.
local function enemyResists(skill)
  local env = build.calcsTab.mainEnv
  if not (skill and skill.skillModList and env and env.enemyDB) then return nil, nil end
  local enemyDB, mods, cfg = env.enemyDB, skill.skillModList, skill.skillCfg
  local list = arr()
  for _, t in ipairs({ "Fire", "Cold", "Lightning", "Chaos" }) do
    local ele = t ~= "Chaos"
    local resist = enemyDB:Override(cfg, t .. "Resist")
    if not resist then
      local other = ele and "ElementalResist" or nil
      resist = enemyDB:Sum("BASE", cfg, t .. "Resist", other) * math.max(calcLib.mod(enemyDB, cfg, t .. "Resist", other), 0)
    end
    local maxRes = math.min(math.max(env.configInput["enemy" .. t .. "Resist"] or data.misc.EnemyMaxResist, data.misc.EnemyMaxResist), data.misc.MaxResistCap)
    resist = math.max(math.min(resist, maxRes), data.misc.ResistFloor)
    local pen = ele and mods:Sum("BASE", cfg, t .. "Penetration", "ElementalPenetration") or mods:Sum("BASE", cfg, "ChaosPenetration")
    local minPen = ele and mods:Sum("BASE", cfg, t .. "PenetrationMinimum", "ElementalPenetrationMinimum") or 0
    local effective = resist > minPen and math.max(resist - pen, minPen) or resist
    list[#list + 1] = { type = t, resist = resist, pen = pen, effective = effective,
      wasted = math.max(0, pen - math.max(0, resist - minPen)) }
  end
  local block
  if mods:Flag(cfg, "CannotShock") then
    for _, row in ipairs(mods:Tabulate("FLAG", cfg, "CannotShock")) do
      local src = row.mod and row.mod.source or ""
      -- "Skill:SupportElementalFocusPlayer" -> the gem's display name when the data knows it
      local id = src:match("^Skill:(.+)$")
      local ge = id and data.skills[id]
      block = ge and ge.name or (src ~= "" and src) or "a modifier"
      break
    end
    block = block or "a modifier"
  end
  return list, block
end

function S.summary()
  local out = build.calcsTab.mainOutput or {}
  local o = {}
  for _, k in ipairs(OUT_KEYS) do o[k] = num(out[k]) end
  -- Chaos Inoculation (or any chaos immunity): the resistance is irrelevant, the page says so
  o.ChaosImmune = (out.ChaosInoculation or out.ChaosMaximumHitTaken == math.huge) and 1 or nil
  -- Build DPS as PoB counts it (power report, comparisons): player + minions.
  local minion = type(out.Minion) == "table" and out.Minion or nil
  o.MinionCombinedDPS = minion and num(minion.CombinedDPS) or nil
  o.MainDPS = (num(out.CombinedDPS) or 0) + (o.MinionCombinedDPS or 0)
  local anyFull = false
  for _, g in ipairs(build.skillsTab.socketGroupList) do
    if g.includeInFullDPS then anyFull = true end
  end
  o.HasFullDPS = anyFull and 1 or 0
  -- Per-type min/max are only computed in CALCS mode (PoB's Calcs tab).
  local src = build.calcsTab.calcsOutput or out
  if type(src.MainHand) == "table" and src.MainHand.TotalMax then src = src.MainHand end
  local types = arr()
  for _, t in ipairs(DMG_TYPES) do
    types[#types + 1] = {
      type = t,
      min = num(src[t .. "Min"]) or 0, max = num(src[t .. "Max"]) or 0,
      hit = num(src[t .. "HitAverage"]) or 0, dot = num(out[t .. "Dot"]) or 0,
      reduction = num(out[t .. "DamageReduction"]), maxHit = num(out[t .. "MaximumHitTaken"]),
    }
  end
  local skillDps = arr()
  for _, s in ipairs(type(out.SkillDPS) == "table" and out.SkillDPS or {}) do
    skillDps[#skillDps + 1] = { name = s.name, dps = num(s.dps) or 0, count = s.count or 1, part = s.skillPart, source = s.source and strip(s.source), trigger = s.trigger }
  end
  local mainSkill = build.calcsTab.mainEnv.player.mainSkill
  local flags = mainSkill and mainSkill.activeEffect and mainSkill.activeEffect.statSet and mainSkill.activeEffect.statSet.skillFlags or {}
  local res, shockBlock = enemyResists(mainSkill)
  return {
    out = o, types = types, skillDps = skillDps,
    isAttack = flags.attack and true or false, isSpell = flags.spell and true or false,
    enemyRes = res, shockBlock = shockBlock,
  }
end

---------------------------------------------------------------------------
-- Items
---------------------------------------------------------------------------

-- Item sockets (PoE2: runes, soul cores, talismans) with the effect of what is socketed.
local function itemSockets(item)
  local n = item.itemSocketCount or 0
  if n == 0 then return nil end
  local out = arr()
  local okTypes, baseType, specificType = pcall(item.GetSocketedAugmentTypes, item)
  for i = 1, n do
    local name = item.runes and item.runes[i]
    if name == "None" then name = nil end
    local mods = arr()
    local rune = name and data.itemMods.Runes and data.itemMods.Runes[name]
    if rune and okTypes then
      for _, key in ipairs({ baseType, specificType }) do
        local m = key and rune[key]
        if type(m) == "table" then
          for _, line in ipairs(m) do
            if type(line) == "string" then mods[#mods + 1] = line end
          end
        end
      end
    end
    out[#out + 1] = { name = name, mods = mods }
  end
  return out
end

local function itemSummary(item)
  return {
    id = item.id, name = item.name, title = item.title, baseName = item.baseName, rarity = item.rarity,
    type = item.type, color = codeToCss(colorCodes[item.rarity] or "^7"),
    implicits = #(item.implicitModLines or {}), explicits = #(item.explicitModLines or {}),
    sockets = itemSockets(item),
  }
end

-- What the off hand accepts with the weapon in this main-hand slot, as PoB's IsItemValidForSlot decides it:
-- a bow takes a quiver, a two-handed weapon nothing (unless Giant's Blood), Instruments of Power a focus with a
-- staff, Lord of the Wilds a sceptre with a talisman.
local function offHandRule(mainSlot)
  local it = build.itemsTab
  local set = it.activeItemSet
  local sel = set and set[mainSlot] and set[mainSlot].selItemId or 0
  local main = sel ~= 0 and it.items[sel]
  local base = main and main.base
  local env = build.calcsTab and build.calcsTab.mainEnv
  local function flag(name)
    if not env then return true end
    local ok, v = pcall(env.modDB.Flag, env.modDB, nil, name)
    return ok and v or false
  end
  local giants, instruments, wilds = flag("GiantsBlood"), flag("InstrumentsOfPower"), flag("LordOfTheWilds")
  local mainType = base and base.type or nil
  local rule = { main = mainType, mainName = main and (main.baseName or main.name) or nil }
  if mainType == "Bow" then
    rule.kind = "quiver"
  elseif mainType == "Talisman" and wilds then
    rule.kind = "sceptre"
  elseif mainType == "Staff" and instruments then
    rule.kind = "focus"
  elseif not base or base.tags.onehand or (giants and (base.tags.axe or base.tags.mace or base.tags.sword)) then
    rule.kind = "normal"
    rule.noWeapon = (mainType == "Wand" or mainType == "Sceptre") or nil
    rule.giants = giants or nil
  else
    rule.kind = "none"
  end
  return rule
end

function S.items()
  local it = build.itemsTab
  local slots = arr()
  local equipped = {}
  for _, slot in ipairs(it.orderedSlots) do
    local ok, shown = pcall(function() return slot:IsShown() end)
    if (ok and shown) or slot.nodeId then
      local sel = slot.selItemId or 0
      local item = it.items[sel]
      if item then equipped[sel] = slot.slotName end
      local nodeName
      if slot.nodeId then
        local n = build.spec.nodes[slot.nodeId]
        nodeName = n and n.dn
        -- allocated sockets, and sockets granted by an item (Voices' Sinister sockets)
        local env = build.calcsTab.mainEnv
        local granted = env and env.grantedPassives and env.grantedPassives[slot.nodeId]
        if not (n and n.alloc) and not granted and not item then goto continue end
      end
      slots[#slots + 1] = {
        name = slot.slotName, label = slot.label or slot.slotName, itemId = item and sel or nil,
        nodeId = slot.nodeId, nodeName = nodeName, weaponSet = slot.weaponSet,
        active = (slot.slotName:match("^Flask") or slot.slotName:match("^Charm")) and (slot.active and true or false) or nil,
        parent = slot.parentSlot and slot.parentSlot.slotName or nil,
        inactive = slot.inactive or nil,
        item = item and itemSummary(item) or nil,
      }
      ::continue::
    end
  end
  local items = arr()
  for _, id in ipairs(it.itemOrderList) do
    local item = it.items[id]
    if item then
      local s = itemSummary(item)
      s.slot = equipped[id]
      items[#items + 1] = s
    end
  end
  local sets = arr()
  for _, id in ipairs(it.itemSetOrderList) do
    local set = it.itemSets[id]
    if set then sets[#sets + 1] = { id = id, title = set.title or ("Set " .. id) } end
  end
  return {
    slots = slots, items = items, sets = sets, activeSet = it.activeItemSetId,
    secondWeapons = activeWeaponSet() == 2,
    weaponSet = activeWeaponSet(), weaponSets = weaponSetCount(),
    offHand = {
      ["Weapon 2"] = offHandRule("Weapon 1"), ["Weapon 2 Swap"] = offHandRule("Weapon 1 Swap"),
      ["Weapon 2 Set 3"] = weaponSetCount() == 3 and offHandRule("Weapon 1 Set 3") or nil,
    },
  }
end

-- Item sets (as in PoB): switch, create (copy of the current set), and weapons I / II choice.
function S.setItemSet(a)
  local it = build.itemsTab
  if a.new then
    local set = it:CopyItemSet(it.activeItemSetId, a.title or ("Set " .. (#it.itemSetOrderList + 1)))
    it:SetActiveItemSet(set.id)
  elseif a.id and it.itemSets[a.id] then
    it:SetActiveItemSet(a.id)
  end
  if a.weaponSet and it.activeItemSet then
    setActiveWeaponSet(it.activeItemSet, math.max(1, math.min(weaponSetCount(), a.weaponSet)))
  elseif a.secondWeapons ~= nil and it.activeItemSet then
    setActiveWeaponSet(it.activeItemSet, a.secondWeapons and 2 or 1)
  end
  it:PopulateSlots()
  undo(it)
  recalc()
  return { ok = true }
end

function S.itemTooltip(a)
  local it = build.itemsTab
  local item = it.items[a.id]
  if not item then error("Unknown item") end
  local prev = it.showStatDifferences
  it.showStatDifferences = a.compare and true or false
  local tt = new("Tooltip"):Tooltip()
  local slot = a.slot and it.slots[a.slot] or nil
  local ok, err = pcall(it.AddItemTooltip, it, tt, item, slot)
  it.showStatDifferences = prev
  if not ok then error(err) end
  -- Remove PoB's own keyboard hint (Ctrl+D).
  local lines = tooltipLines(tt)
  local clean = arr()
  for _, l in ipairs(lines) do
    local txt = ""
    for _, s in ipairs(l.segs or {}) do txt = txt .. s.t end
    if not txt:match("^Tip:") then clean[#clean + 1] = l end
  end
  if #clean > 0 and clean[#clean].sep then clean[#clean] = nil end
  return { lines = clean, raw = item:BuildRaw() }
end

function S.equipItem(a)
  local it = build.itemsTab
  local slot = it.slots[a.slot]
  if not slot then error("Unknown slot: " .. tostring(a.slot)) end
  if a.id and a.id ~= 0 then
    local item = it.items[a.id]
    if not item then error("Unknown item") end
    if not it:IsItemValidForSlot(item, a.slot) then error("This item does not fit in " .. a.slot) end
  end
  slot:SetSelItemId(a.id or 0)
  it:PopulateSlots()
  undo(it)
  recalc()
  return { ok = true }
end

-- Adds an item pasted from the game (Ctrl+C) or from PoB. If slot is given, equips it there.
-- A unique typed as just its name and base ("Maligaro's Virtuosity" / "Fine Bracers") parses as an item with
-- no modifiers: take the full version from PoB's unique list instead.
local function fillUnique(item)
  if item.rarity ~= "UNIQUE" or not item.title or not item.baseName then return item end
  if #(item.explicitModLines or {}) > 0 then return item end
  local m = __mainObject__ and __mainObject__.main
  local src = m and m.uniqueDB and m.uniqueDB.list[item.title .. ", " .. item.baseName]
  if not src then return item end
  local full = new("Item"):Item(src.raw)
  return #(full.explicitModLines or {}) > 0 and full or item
end

function S.addItem(a)
  local it = build.itemsTab
  local item = new("Item"):Item(a.raw)
  if not item.base then error("Item not recognised: check the pasted text (copy the item in game with Ctrl+C).") end
  item = fillUnique(item)
  item:NormaliseQuality()
  if a.replaceId and it.items[a.replaceId] then
    -- Replaced in place, like PoB's item editor: same id, so every item set, tree socket and list position keeps it
    item.id = a.replaceId
    it:AddItem(item, true)
    local s = it:GetEquippedSlotForItem(item)
    if s and not it:IsItemValidForSlot(item, s.slotName) then s:SetSelItemId(0) end
    if a.slot and it.slots[a.slot] and it:IsItemValidForSlot(item, a.slot) then it.slots[a.slot]:SetSelItemId(item.id) end
  else
    it:AddItem(item, a.slot ~= nil)
    if a.slot and it.slots[a.slot] and it:IsItemValidForSlot(item, a.slot) then
      it.slots[a.slot]:SetSelItemId(item.id)
    end
  end
  it:PopulateSlots()
  undo(it)
  recalc()
  return { id = item.id }
end

function S.deleteItem(a)
  local it = build.itemsTab
  local item = it.items[a.id]
  if not item then return { ok = true } end
  it:DeleteItem(item)
  build.modFlag = true
  recalc()
  return { ok = true }
end

---------------------------------------------------------------------------
-- Item database: PoB uniques and bases (like PoB's "Unique DB" tab)
---------------------------------------------------------------------------

local function mainObj() return __mainObject__ and __mainObject__.main end

local function modTexts(item)
  local out = arr()
  for _, key in ipairs({ "enchantModLines", "runeModLines", "implicitModLines", "explicitModLines" }) do
    for _, l in ipairs(item[key] or {}) do
      if l.line then
        local ok, txt = pcall(itemLib.formatModLine, l, true)
        out[#out + 1] = strip(ok and txt or l.line)
      end
    end
  end
  return out
end

local dbCache
-- Item bases by display name. PoB keyed `data.itemBases` by name until December 2026; it now keys them by GGG's base
-- type Id ("Metadata/Items/...") with `data.getItemBase(name)` giving a name's default base. Both are read here.
local function baseOf(key)
  if type(key) ~= "string" then return nil end
  local d = build.data
  return d.itemBases[key] or (d.getItemBase and d.getItemBase(key)) or nil
end
-- Every base once, with its display name: fn(name, base)
local function eachBase(fn)
  local seen = {}
  for key, base in pairs(build.data.itemBases) do
    local name = base.name or key
    if not seen[name] then
      local def = baseOf(name) or base
      seen[name] = true
      fn(name, def)
    end
  end
end

-- Runeforged bases (Verisium, patch 0.5): every regular base has a "Runeforged" twin with less Armour, Evasion and
-- Energy Shield, Runic Ward, and sometimes another implicit. The lists show the regular base only, and the item can be
-- switched to its twin (a yes / no choice), so the twins do not fill the lists twice.
local function isRuneforged(name) return type(name) == "string" and name:match("^Runeforged ") ~= nil end
-- The other base of the pair (regular <-> Runeforged), nil when there is none to pick
local function runeforgeTwin(name)
  if type(name) ~= "string" then return nil end
  local other = isRuneforged(name) and name:sub(12) or ("Runeforged " .. name)
  local b = baseOf(other)
  if b and not b.hidden then return other end
end

-- Full list (filtering and search happen in the interface, which is instant).
function S.itemDb()
  if dbCache then return dbCache end
  local m = mainObj()
  local uniques = arr()
  for name, item in pairs(m and m.uniqueDB and m.uniqueDB.list or {}) do
    if item.base then
      local req = item.requirements or {}
      uniques[#uniques + 1] = {
        key = name, name = item.title or name, base = item.baseName, type = item.type,
        subType = item.base.subType, slot = item:GetPrimarySlot(), level = req.level or 0,
        str = req.str or 0, dex = req.dex or 0, int = req.int or 0,
        league = item.league, source = item.source, mods = modTexts(item),
        variants = item.variantList and #item.variantList or nil,
      }
    end
  end
  table.sort(uniques, function(a, b) return a.name:gsub("^The ", "") < b.name:gsub("^The ", "") end)
  local bases = arr()
  eachBase(function(name, base)
    if not base.hidden and not (isRuneforged(name) and runeforgeTwin(name)) then
      local req = base.req or {}
      local implicits = arr()
      for line in (base.implicit or ""):gmatch("[^\n]+") do implicits[#implicits + 1] = line end
      local stats = {}
      if base.armour then
        for _, k in ipairs({ "Armour", "Evasion", "EnergyShield", "Ward", "BlockChance" }) do
          local v = base.armour[k] or base.armour[k .. "Base"] or base.armour[k:sub(1,1):lower() .. k:sub(2) .. "Base"]
          if type(v) == "number" and v > 0 then stats[k] = v end
        end
      end
      if base.weapon then
        stats.PhysicalMin = base.weapon.PhysicalMin
        stats.PhysicalMax = base.weapon.PhysicalMax
        stats.AttackRate = base.weapon.AttackRateBase
        stats.Crit = base.weapon.CritChanceBase
      end
      bases[#bases + 1] = {
        key = name, name = name, type = base.type, subType = base.subType,
        level = req.level or 0, str = req.str or 0, dex = req.dex or 0, int = req.int or 0,
        mods = implicits, stats = stats, runeforged = runeforgeTwin(name) and true or nil,
      }
    end
  end)
  table.sort(bases, function(a, b) return a.name < b.name end)
  dbCache = { uniques = uniques, bases = bases, loading = (m and m.uniqueDB and m.uniqueDB.loading) and true or nil }
  if dbCache.loading then local c = dbCache; dbCache = nil; return c end
  return dbCache
end

local function dbItem(a)
  if a.kind == "unique" then
    local m = mainObj()
    local item = m and m.uniqueDB and m.uniqueDB.list[a.key]
    if not item then error("Unknown unique: " .. tostring(a.key)) end
    return item
  end
  local base = baseOf(a.key)
  if not base then error("Unknown base: " .. tostring(a.key)) end
  local item = new("Item"):Item("Rarity: Normal\n" .. a.key .. "\n" .. a.key)
  item:NormaliseQuality()
  item:BuildModList()
  return item
end

-- Tooltip of a database item, with what it would change if equipped.
function S.dbTooltip(a)
  local it = build.itemsTab
  local item = dbItem(a)
  local prev = it.showStatDifferences
  it.showStatDifferences = true
  local tt = new("Tooltip"):Tooltip()
  local ok, err = pcall(it.AddItemTooltip, it, tt, item, nil, true)
  it.showStatDifferences = prev
  if not ok then error(err) end
  local clean = arr()
  for _, l in ipairs(tooltipLines(tt)) do
    local txt = ""
    for _, s in ipairs(l.segs or {}) do txt = txt .. s.t end
    if not txt:match("^Tip:") then clean[#clean + 1] = l end
  end
  if #clean > 0 and clean[#clean].sep then clean[#clean] = nil end
  return { lines = clean, raw = item:BuildRaw() }
end

-- Adds the item to the build (and equips it in its slot if possible), like Ctrl+click in PoB.
function S.dbAdd(a)
  local it = build.itemsTab
  local src = dbItem(a)
  local item = new("Item"):Item(src.raw or src:BuildRaw())
  item:NormaliseQuality()
  it:AddItem(item, true)
  local slotName = a.slot or (a.equip ~= false and item:GetPrimarySlot()) or nil
  if slotName and it.slots[slotName] then
    if not a.slot and it.slots[slotName].weaponSet == 1 and activeWeaponSet() > 1 then
      local swapped = slotName .. SET_SUFFIX[activeWeaponSet()]
      if it.slots[swapped] then slotName = swapped end
    end
    if it:IsItemValidForSlot(item, slotName) then it.slots[slotName]:SetSelItemId(item.id) else slotName = nil end
  else
    slotName = nil
  end
  it:PopulateSlots()
  undo(it)
  recalc()
  return { id = item.id, slot = slotName }
end

---------------------------------------------------------------------------
-- Item workshop: create an item (base + prefixes/suffixes with tiers), adjust the values
-- of a unique, or check a pasted item before adding it. One item in progress at a time.
---------------------------------------------------------------------------

local craft -- item being edited
local craftSlot -- target slot (for the comparison)

local craftBasesCache
function S.craftBases()
  if craftBasesCache then return craftBasesCache end
  local d = build.data
  local types = arr()
  for _, t in ipairs(d.itemBaseTypeList) do
    local bases = arr()
    local seen = {}
    for _, b in ipairs(d.itemBaseLists[t] or {}) do
      -- One entry per name (PoB now lists bases sharing a name apart; the name's default base is used)
      if not b.base.hidden and not seen[b.name] and not (isRuneforged(b.name) and runeforgeTwin(b.name)) then
        seen[b.name] = true
        bases[#bases + 1] = {
          name = b.name, label = b.label, level = b.base.req and b.base.req.level or 0, implicit = b.base.implicit,
          runeforged = runeforgeTwin(b.name) and true or nil,
        }
      end
    end
    if #bases > 0 then types[#types + 1] = { type = t, bases = bases } end
  end
  craftBasesCache = { types = types }
  return craftBasesCache
end

local function modText(mod)
  local t = {}
  for i, line in ipairs(mod) do t[i] = line end
  return table.concat(t, " / ")
end

-- Affix family: same stats (statOrder), weakest to strongest.
local function familyOf(item, modId)
  local mod = item.affixes[modId]
  local list = {}
  for id, m in pairs(item.affixes) do
    if m.type == mod.type and tableDeepEquals(m.statOrder, mod.statOrder) and item:GetModSpawnWeight(m) > 0 then
      list[#list + 1] = id
    end
  end
  local found = false
  for _, id in ipairs(list) do if id == modId then found = true end end
  if not found then list[#list + 1] = modId end
  table.sort(list, function(a, b) return item.affixes[a].level < item.affixes[b].level end)
  return list
end

local function familyLabel(item, ids)
  local top = item.affixes[ids[#ids]]
  local s = modText(top)
  if #ids > 1 then s = s:gsub("%(%-?[%d%.]+%-%-?[%d%.]+%)", "#"):gsub("%-?%d+%.?%d*", "#") end
  return s
end

local function familyMods(item, ids)
  local mods = arr()
  for i, id in ipairs(ids) do
    local m = item.affixes[id]
    mods[i] = { id = id, level = m.level, affix = m.affix, text = modText(m), tier = #ids - i + 1 }
  end
  return mods
end

local function affixSlots(item, key)
  local out = arr()
  local limit = item[key].limit or (item.affixLimit / 2)
  for i = 1, limit do
    local a = item[key][i] or { modId = "None" }
    local mod = item.affixes and item.affixes[a.modId]
    local e = { index = i, modId = mod and a.modId or nil, range = a.range or 0.5 }
    if mod then
      local ids = familyOf(item, a.modId)
      e.label = familyLabel(item, ids)
      e.mods = familyMods(item, ids)
      for j, id in ipairs(ids) do if id == a.modId then e.tier = #ids - j + 1 end end
    end
    out[#out + 1] = e
  end
  return out
end

-- Numbers of a shown mod line, and its shape (the line with every number as #), to find the affix it comes from.
local function lineNumbers(text)
  local nums = {}
  for n in text:gmatch("%d+%.?%d*") do nums[#nums + 1] = tonumber(n) end
  return nums
end
local function lineShape(text)
  return (text:gsub("%((%-?[%d%.]+)%-(%-?[%d%.]+)%)", "#"):gsub("%d+%.?%d*", "#"):gsub("%+#", "#"):lower())
end

-- A fixed-value line: its numbers, and the tiers of the affix family whose line has the same shape (weakest first):
-- each tier's range for every number.
local function fixedLineValues(item, text)
  local nums = lineNumbers(text)
  if #nums == 0 then return nil end
  local shape = lineShape(text)
  local tiers = {}
  local affixType
  for id, mod in pairs(item.affixes or {}) do
    if (mod.type == "Prefix" or mod.type == "Suffix") and #mod == 1 and lineShape(mod[1]) == shape and item:GetModSpawnWeight(mod) > 0 then
      local lo, hi = {}, {}
      for a, b in mod[1]:gmatch("%((%-?[%d%.]+)%-(%-?[%d%.]+)%)") do
        lo[#lo + 1] = math.min(tonumber(a), tonumber(b))
        hi[#hi + 1] = math.max(tonumber(a), tonumber(b))
      end
      if #lo == #nums then
        tiers[#tiers + 1] = { id = id, level = mod.level or 0, min = lo, max = hi }
        affixType = mod.type
      end
    end
  end
  table.sort(tiers, function(x, y) return x.level < y.level end)
  local out = arr()
  for k, t in ipairs(tiers) do
    out[#out + 1] = { tier = #tiers - k + 1, level = t.level, min = copyArr(t.min), max = copyArr(t.max) }
  end
  return { text = text, values = copyArr(nums), tiers = out, affixType = affixType }
end

-- How many rune sockets an item can have: its base's limit (Artificer's Orbs in game), one more when corrupted
-- (a Vaal Orb can add a socket beyond the maximum), 6 at most as PoB reads them; 0 if the base takes none.
local function socketCap(item)
  local base = (item.base and item.base.socketLimit) or ((item.itemSocketCount or 0) > 0 and item.itemSocketCount) or 0
  if base == 0 then return 0 end
  return math.min(6, base + (item.corrupted and 1 or 0))
end

-- Regular (false) or Runeforged (true) base of an item that can switch; nil for uniques and bases without a twin
local function runeforgeState(item)
  if item.rarity == "UNIQUE" or item.rarity == "RELIC" or not runeforgeTwin(item.baseName) then return nil end
  return isRuneforged(item.baseName)
end

local function craftState(item, slotName)
  local it = build.itemsTab
  if not item then return { empty = true } end
  local prev = it.showStatDifferences
  it.showStatDifferences = true
  local tt = new("Tooltip"):Tooltip()
  local ok, err = pcall(it.AddItemTooltip, it, tt, item, slotName and it.slots[slotName] or nil)
  it.showStatDifferences = prev
  if not ok then error(err) end
  local lines = arr()
  for _, l in ipairs(tooltipLines(tt)) do
    local txt = ""
    for _, s in ipairs(l.segs or {}) do txt = txt .. s.t end
    if not txt:match("^Tip:") then lines[#lines + 1] = l end
  end
  -- Lines with a variable value (uniques, PoB items): one slider each
  local ranges = arr()
  -- Lines with a fixed value (an item copied from the game whose affixes PoB cannot all name): the value can be
  -- changed, on a gauge over the tiers of the affix family the line belongs to when one is found
  local values = arr()
  if not item.crafted then
    for _, key in ipairs({ "implicitModLines", "explicitModLines" }) do
      for i, l in ipairs(item[key] or {}) do
        if l.line:match("%(%-?[%d%.]+%-%-?[%d%.]+%)") and item:CheckModLineVariant(l) then
          local okF, shown = pcall(itemLib.formatModLine, l)
          ranges[#ranges + 1] = {
            section = key == "implicitModLines" and "implicit" or "explicit", index = i,
            text = l.line, range = l.range or 0.5, value = strip(okF and shown or l.line),
          }
        elseif key == "explicitModLines" and not (l.rune or l.enchant or l.implicit) and l.line:match("%d") and item:CheckModLineVariant(l) then
          local okV, v = pcall(fixedLineValues, item, l.line)
          if okV and v then
            v.section, v.index = "explicit", i
            v.crafted = l.crafted or nil
            v.fractured = l.fractured or nil
            v.desecrated = l.desecrated or nil
            values[#values + 1] = v
          end
        end
      end
    end
  end
  local slots = arr()
  for _, slot in ipairs(it.orderedSlots) do
    local okS, shownS = pcall(function() return slot:IsShown() end)
    if okS and shownS and not slot.nodeId and it:IsItemValidForSlot(item, slot.slotName) then slots[#slots + 1] = slot.slotName end
  end
  local variants
  if item.variantList and #item.variantList > 1 then variants = copyArr(item.variantList) end
  -- Unique bases of patch 0.5's Verisium: the regular base, Runeforged or Runemastered versions (PoB's "Base Variant")
  local baseVariants
  if item.baseList and #item.baseList > 1 then baseVariants = copyArr(item.baseList) end
  return {
    baseVariants = baseVariants, baseVariant = baseVariants and (item.selectedBase or 1) or nil,
    -- Regular or Runeforged base (not for uniques: their Verisium versions are the base variants above)
    runeforged = runeforgeState(item),
    name = item.title or item.name, baseName = item.baseName, type = item.type, rarity = item.rarity,
    crafted = item.crafted and true or false, quality = item.quality, hasQuality = item.base and item.base.quality ~= nil or false,
    prefixes = item.crafted and affixSlots(item, "prefixes") or arr(),
    suffixes = item.crafted and affixSlots(item, "suffixes") or arr(),
    ranges = ranges, values = values, variants = variants, variant = item.variant,
    slots = slots, slot = slotName, primarySlot = item:GetPrimarySlot(),
    level = item.requirements and item.requirements.level or 0,
    lines = lines, raw = item:BuildRaw(), sockets = itemSockets(item),
    -- How many rune sockets the base can have (Artificer's Orbs in game), 0 if none
    socketLimit = socketCap(item),
    corrupted = item.corrupted and true or false,
  }
end

local function rebuild()
  craft:BuildAndParseRaw()
  if craft.crafted then craft:Craft() end
end

-- Blank item of a base, ready for prefixes and suffixes (PoB's "Craft item").
local function newCraftItem(baseName, rarityIn, title)
  local base = baseOf(baseName)
  if not base then error("Unknown base: " .. tostring(baseName)) end
  local a = { base = baseName, rarity = rarityIn, name = title }
  local item = new("Item"):Item()
  item.name = a.base
  item.base = base
  item.baseName = a.base
  item.charmLimit = base.charmLimit
  item.spiritValue = base.spiritValue
  item.buffModLines, item.enchantModLines, item.runeModLines = {}, {}, {}
  item.classRequirementModLines, item.implicitModLines, item.explicitModLines = {}, {}, {}
  item.sockets, item.runes = {}, {}
  item.quality = base.quality and 0 or nil
  if base.socketLimit and (base.weapon or base.armour or base.tags.wand or base.tags.staff or base.tags.sceptre) then
    for _ = 1, base.socketLimit do table.insert(item.sockets, { group = 0 }) end
    item.itemSocketCount = #item.sockets
  end
  local rarity = a.rarity or "RARE"
  if (base.flask or base.type == "Charm" or (base.type == "Jewel" and base.subType == "Charm")) and rarity == "RARE" then rarity = "MAGIC" end
  if rarity == "MAGIC" or rarity == "RARE" then item.crafted = true end
  item.rarity = rarity
  if rarity == "RARE" then item.title = (a.name and a.name:match("%S")) and a.name or "New item" end
  if base.implicit then
    local idx = 1
    for line in base.implicit:gmatch("[^\n]+") do
      local modList, extra = modLib.parseMod(line)
      table.insert(item.implicitModLines, { line = line, extra = extra, modList = modList or {}, modTags = base.implicitModTypes and base.implicitModTypes[idx] or {} })
      idx = idx + 1
    end
  end
  if base.variantList then
    item.variantList = copyTable(base.variantList, true)
    item.variant = 1
    item.baseLines = {}
  end
  item:NormaliseQuality()
  item:BuildAndParseRaw()
  if item.crafted then item:Craft() end
  return item
end

-- Runes, soul cores and talismans that fit the edited item's sockets (as PoB's rune drop-downs list them).
function S.craftRunes()
  if not craft then return arr() end
  local out = arr()
  local ok, list = pcall(build.itemsTab.GetValidRunesForItem, build.itemsTab, craft)
  for _, r in ipairs(ok and list or {}) do
    if r.name ~= "None" then
      out[#out + 1] = { name = r.name, kind = r.type, lines = copyArr(r.lines), level = r.req or 0 }
    end
  end
  table.sort(out, function(x, y) if x.kind ~= y.kind then return (x.kind or "") < (y.kind or "") end return x.name < y.name end)
  return out
end

-- Number of rune sockets of the edited item (0 to the base's limit, one more when corrupted; PoB caps it at 6).
function S.craftSetSockets(a)
  if not craft then error("No item is being edited") end
  local n = math.max(0, math.min(math.floor(tonumber(a.count) or 0), socketCap(craft)))
  craft.itemSocketCount = n
  for k = n + 1, #craft.runes do craft.runes[k] = nil end
  craft:UpdateRunes()
  craft:BuildAndParseRaw()
  if craft.crafted then craft:Craft() end
  return craftState(craft, craftSlot)
end

-- Switches the edited item between its regular base and its Runeforged twin. The affixes stay; the base's numbers
-- (Armour, Evasion, Energy Shield, Runic Ward) and its implicits follow the new base. Implicits that are not the base's
-- (corrupted, pasted) are kept.
function S.craftSetRuneforged(a)
  if not craft then error("No item is being edited") end
  if craft.rarity == "UNIQUE" or craft.rarity == "RELIC" then error("A unique item's Verisium versions are its base variants") end
  local wanted = a.on and true or false
  if isRuneforged(craft.baseName) == wanted then return craftState(craft, craftSlot) end
  local newName = runeforgeTwin(craft.baseName)
  if not newName then error("This base has no Runeforged version") end
  local old, nb = craft.baseName, baseOf(newName)
  local oldImplicit = (craft.base and craft.base.implicit) or ""
  local lines = {}
  for _, l in ipairs(craft.implicitModLines or {}) do lines[#lines + 1] = l.line end
  if table.concat(lines, "\n") == oldImplicit:gsub("\r", "") then
    craft.implicitModLines = {}
    local idx = 1
    for line in (nb.implicit or ""):gmatch("[^\n]+") do
      local modList, extra = modLib.parseMod(line)
      table.insert(craft.implicitModLines, { line = line, extra = extra, modList = modList or {}, modTags = nb.implicitModTypes and nb.implicitModTypes[idx] or {} })
      idx = idx + 1
    end
  end
  if type(craft.name) == "string" then
    local s, e = craft.name:find(old, 1, true)
    if s then craft.name = craft.name:sub(1, s - 1) .. newName .. craft.name:sub(e + 1) end
  end
  craft.baseName, craft.base = newName, nb
  rebuild()
  return craftState(craft, craftSlot)
end

-- Corrupts the edited item (Vaal Orb) or takes the corruption back. A corrupted item can have one socket beyond
-- its base's maximum; taking the corruption back removes that extra socket.
function S.craftSetCorrupted(a)
  if not craft then error("No item is being edited") end
  craft.corrupted = a.on and true or nil
  local cap = socketCap(craft)
  if (craft.itemSocketCount or 0) > cap then
    craft.itemSocketCount = cap
    for k = cap + 1, #craft.runes do craft.runes[k] = nil end
    craft:UpdateRunes()
  end
  craft:BuildAndParseRaw()
  if craft.crafted then craft:Craft() end
  return craftState(craft, craftSlot)
end

-- Puts a rune (or nothing) in socket `index` of the edited item.
function S.craftSetRune(a)
  if not craft then error("No item is being edited") end
  local i = math.floor(tonumber(a.index) or 0)
  if i < 1 or i > (craft.itemSocketCount or 0) then error("This item has no socket " .. tostring(a.index)) end
  for k = #craft.runes + 1, craft.itemSocketCount do craft.runes[k] = "None" end
  craft.runes[i] = (a.name and a.name ~= "") and a.name or "None"
  craft:UpdateRunes()
  craft:BuildAndParseRaw()
  if craft.crafted then craft:Craft() end
  return craftState(craft, craftSlot)
end

-- New item from a base (like PoB's "Craft item").
function S.craftNew(a)
  craft = newCraftItem(a.base, a.rarity, a.name)
  craftSlot = a.slot
  return craftState(craft, craftSlot)
end

---------------------------------------------------------------------------
-- Craft simulator (Craft tab). The rules (currencies, omens, random picks) run in the interface; the engine gives
-- the affixes a base can roll and shows the item it ends up with, compared with what the build wears.
-- PoE2's real spawn weights are not published (PoB and the game data only say if an affix can roll: 0 or 1), so
-- each affix gets an estimated weight from its tier: the best tiers are the rarest. The interface says so.
---------------------------------------------------------------------------

local EST_WEIGHT = { 100, 250, 500 } -- tier 1, 2, 3; every lower tier 1000
local craftPoolCache = {}

function S.craftPool(a)
  if craftPoolCache[a.base] then return craftPoolCache[a.base] end
  local item = newCraftItem(a.base, "RARE", "Craft")
  if not item.affixes then error("This base takes no prefixes or suffixes") end
  local fams = {}
  for id, mod in pairs(item.affixes) do
    if (mod.type == "Prefix" or mod.type == "Suffix") and item:GetModSpawnWeight(mod) > 0 then
      local fam = mod.type .. ":" .. (mod.group or table.concat(mod.statOrder or {}, ","))
      fams[fam] = fams[fam] or {}
      table.insert(fams[fam], id)
    end
  end
  local mods = arr()
  for fam, ids in pairs(fams) do
    -- Best tier first (tier 1 = highest level)
    table.sort(ids, function(x, y) return (item.affixes[x].level or 0) > (item.affixes[y].level or 0) end)
    local top = item.affixes[ids[1]]
    local label = modText(top)
    if #ids > 1 then label = label:gsub("%(%-?[%d%.]+%-%-?[%d%.]+%)", "#"):gsub("%-?%d+%.?%d*", "#") end
    for i, id in ipairs(ids) do
      local m = item.affixes[id]
      local lines = arr()
      for j, line in ipairs(m) do lines[j] = line end
      mods[#mods + 1] = {
        id = id, fam = fam, label = label, type = m.type, group = m.group or fam, level = m.level or 0,
        affix = m.affix, lines = lines, tags = copyArr(m.modTags or {}),
        tier = i, tiers = #ids, weight = EST_WEIGHT[i] or 1000,
      }
    end
  end
  table.sort(mods, function(x, y)
    if x.fam ~= y.fam then return x.fam < y.fam end
    return x.tier < y.tier
  end)
  -- Essences usable on this base and the affix each one adds. Affixes only essences give (not in the random pool)
  -- are added with weight 0: they never roll, but can be wanted and shown.
  local essences = arr()
  local famLevels = {}
  for _, m in ipairs(mods) do
    famLevels[m.fam] = famLevels[m.fam] or {}
    table.insert(famLevels[m.fam], m.level)
  end
  local seen = {}
  for _, m in ipairs(mods) do seen[m.id] = true end
  local itemType = (item.type == "Staff" and item.base.subType) or item.type
  for key, e in pairs(build.data.essences or {}) do
    local modId = e.mods and e.mods[itemType]
    local mod = modId and (item.affixes[modId] or (build.data.itemMods.Exclusive or {})[modId])
    if mod and (mod.type == "Prefix" or mod.type == "Suffix") then
      if not seen[modId] then
        seen[modId] = true
        local fam = mod.type .. ":" .. (mod.group or table.concat(mod.statOrder or {}, ","))
        local tier = 1
        for _, lv in ipairs(famLevels[fam] or {}) do if lv > (mod.level or 0) then tier = tier + 1 end end
        local lines = arr()
        for j, line in ipairs(mod) do lines[j] = line end
        local label = modText(mod)
        if famLevels[fam] then
          for _, m in ipairs(mods) do if m.fam == fam then label = m.label break end end
        end
        mods[#mods + 1] = {
          id = modId, fam = fam, label = label, type = mod.type, group = mod.group or fam, level = mod.level or 0,
          affix = mod.affix, lines = lines, tags = copyArr(mod.modTags or {}),
          tier = tier, tiers = famLevels[fam] and (#famLevels[fam] + 1) or 1, weight = 0, essenceOnly = true,
        }
      end
      local name = e.name
      essences[#essences + 1] = {
        name = name, kind = e.type, level = e.tierLevel or 0, modId = modId,
        -- Perfect (and corrupted) essences work on rare items: they take an affix away and add theirs
        rare = (name:match("^Perfect ") or key:match("Corrupted")) and true or false,
      }
    end
  end
  -- Desecrated affixes only bones give (Ulaman, Amanamu, Kurgal), as PoB's item editor lists them. Weight 0: they
  -- never roll from orbs; the Well of Souls offers them (rules in the interface).
  local LORDS = { ulaman_mod = "Ulaman", amanamu_mod = "Amanamu", kurgal_mod = "Kurgal", unveiled_mod = false }
  for modId, mod in pairs(build.data.itemMods.Desecrated or {}) do
    if (mod.type == "Prefix" or mod.type == "Suffix") and not seen[modId] then
      local lord
      for _, tag in ipairs(mod.modTags or {}) do
        if LORDS[tag] ~= nil then lord = LORDS[tag] or lord or "" end
      end
      if lord and item:GetModSpawnWeight(mod) > 0 then
        seen[modId] = true
        local lines = arr()
        for j, line in ipairs(mod) do lines[j] = line end
        mods[#mods + 1] = {
          id = modId, fam = "Desecrated:" .. modId, label = modText(mod), type = mod.type, group = mod.group or modId,
          level = mod.level or 0, affix = mod.affix, lines = lines, tags = copyArr(mod.modTags or {}),
          tier = 1, tiers = 1, weight = 0, desecratedOnly = true, lord = lord ~= "" and lord or nil,
        }
      end
    end
  end
  table.sort(essences, function(x, y)
    if x.kind ~= y.kind then return x.kind < y.kind end
    return x.level < y.level
  end)
  local b = item.base
  local res = {
    base = a.base, type = item.type, level = b.req and b.req.level or 0, implicit = b.implicit,
    prefixLimit = item.prefixes.limit or (item.affixLimit / 2), suffixLimit = item.suffixes.limit or (item.affixLimit / 2),
    slot = item:GetPrimarySlot(), mods = mods, essences = essences,
  }
  craftPoolCache[a.base] = res
  return res
end

-- The simulated item as the item editor shows it (lines compared with the slot), with its raw text to add it.
function S.craftSimEval(a)
  local rarity = a.rarity == "MAGIC" and "MAGIC" or a.rarity == "NORMAL" and "NORMAL" or "RARE"
  local item = newCraftItem(a.base, rarity, a.name)
  if item.crafted then
    wipeTable(item.prefixes); wipeTable(item.suffixes)
    local limits = rarity == "MAGIC" and { 1, 1 } or { item.affixLimit / 2, item.affixLimit / 2 }
    item.prefixes.limit, item.suffixes.limit = limits[1], limits[2]
    -- Affixes only essences or bones give are not in the base's list: seen through a copy that falls back on it
    local excl = build.data.itemMods.Exclusive or {}
    local desecrated = build.data.itemMods.Desecrated or {}
    for _, m in ipairs(a.mods or {}) do
      local extra = excl[m.id] or desecrated[m.id]
      if item.affixes and not item.affixes[m.id] and extra then
        if not item.essenceAffixes then
          item.essenceAffixes = setmetatable({}, { __index = item.affixes })
          item.affixes = item.essenceAffixes
        end
        rawset(item.affixes, m.id, extra)
      end
    end
    for _, m in ipairs(a.mods or {}) do
      local mod = item.affixes and item.affixes[m.id]
      if mod then
        local key = mod.type == "Prefix" and item.prefixes or item.suffixes
        if #key < key.limit then key[#key + 1] = { modId = m.id, range = tonumber(m.range) or 0.5, fractured = m.fractured and true or nil } end
      end
    end
    for _, key in ipairs({ item.prefixes, item.suffixes }) do
      for i = #key + 1, key.limit do key[i] = { modId = "None" } end
    end
    item:Craft()
  end
  -- Recrafting a build item: its quality and runes stay, so the comparison only shows what the affixes change
  local from = a.fromId and build.itemsTab.items[a.fromId]
  if from then
    if from.quality and item.base.quality then item.quality = from.quality end
    -- Same sockets as the worn item (none if it has none), with its runes
    local n = from.itemSocketCount or 0
    item.itemSocketCount = n
    item.sockets, item.runes = {}, {}
    for i = 1, n do
      item.sockets[i] = { group = 0 }
      item.runes[i] = (from.runes and from.runes[i]) or "None"
    end
    item:UpdateRunes()
    item:BuildAndParseRaw()
    if item.crafted then item:Craft() end
  end
  if a.corrupted then
    item.corrupted = true
    item:BuildAndParseRaw()
  end
  -- Desecrated affixes: their lines are flagged like in the game's copy, so the tooltip and the item text show them
  -- as such (set last: re-reading the item text rebuilds its lines from the affix list and drops the flag).
  -- Lines are matched by their wording (numbers left out: a line may keep its range or show its rolled value)
  local function shape(l) return ((l:gsub("%(%-?[%d%.]+%-%-?[%d%.]+%)", "#"):gsub("%-?%d+%.?%d*", "#"))) end
  local marked = {}
  for _, m in ipairs(a.mods or {}) do
    local mod = m.desecrated and ((build.data.itemMods.Desecrated or {})[m.id] or (item.affixes and item.affixes[m.id]))
    if mod then
      for _, line in ipairs(mod) do marked[shape(line)] = true end
    end
  end
  if next(marked) then
    for _, modLine in ipairs(item.explicitModLines or {}) do
      if marked[shape(modLine.line)] then modLine.desecrated = true end
    end
  end
  local slot = a.slot or item:GetPrimarySlot()
  if slot and not build.itemsTab.slots[slot] then slot = nil end
  local st = craftState(item, slot)
  if item.essenceAffixes then
    -- PoB reads "Prefix: <id>" lines from its own affix list only: an essence affix would be lost when the item is
    -- added. Written as a plain rare item instead (its modifier lines as they are).
    local out = {}
    for line in (st.raw .. "\n"):gmatch("(.-)\n") do
      if not line:match("^Crafted: ") and not line:match("^Prefix: ") and not line:match("^Suffix: ") then out[#out + 1] = line end
    end
    st.raw = table.concat(out, "\n")
  end
  return st
end

---------------------------------------------------------------------------
-- AI craft: for a base, finds the prefixes and suffixes that raise a chosen number the most for this build.
-- Every number comes from the engine (the item is tried in the slot by PoB's calculator); nothing is estimated.
-- 1. each affix family the base can roll (best tier up to the item level) is tried alone;
-- 2. the item is built affix by affix, each time keeping the one that adds the most to what is already chosen
--    (so overlapping stats are not counted twice), among the best singles of each kind.
---------------------------------------------------------------------------

local AI_METRICS = {
  fullDps = { label = "Full DPS", full = true },
  mainDps = { label = "Main skill DPS" },
  ehp = { label = "Effective hit pool" },
  life = { label = "Life" },
}

local function metricOf(key, o)
  if key == "fullDps" then
    return num(o.FullDPS) or ((num(o.CombinedDPS) or 0) + (type(o.Minion) == "table" and (num(o.Minion.CombinedDPS) or 0) or 0))
  elseif key == "mainDps" then
    return (num(o.CombinedDPS) or 0) + (type(o.Minion) == "table" and (num(o.Minion.CombinedDPS) or 0) or 0)
  elseif key == "ehp" then
    return num(o.TotalEHP) or 0
  else
    return num(o.Life) or 0
  end
end

function S.aiCraft(a)
  local t0 = os.clock()
  local metric = AI_METRICS[a.metric] and a.metric or "fullDps"
  local ilvl = tonumber(a.ilvl) or 82
  -- How good the item is: which tier of each affix family is used (1 = best the item level allows) and how it rolls.
  -- "common" is what a player can find or craft in a few tries; "mirror" is every affix at its best.
  local QUALITY = { common = { tier = 3, roll = 0.5 }, good = { tier = 2, roll = 0.5 }, mirror = { tier = 1, roll = 1 } }
  local quality = QUALITY[a.quality] and a.quality or "common"
  local wantTier = QUALITY[quality].tier
  local roll = QUALITY[quality].roll
  local item = newCraftItem(a.base, "RARE", "AI Craft")
  if not item.affixes then error("This base takes no prefixes or suffixes") end
  local it = build.itemsTab
  local slot = a.slot or item:GetPrimarySlot()
  if not slot or not it.slots[slot] then error("No slot for this base") end
  local limits = { Prefix = item.prefixes.limit or (item.affixLimit / 2), Suffix = item.suffixes.limit or (item.affixLimit / 2) }

  local calcFunc, base = build.calcsTab:GetMiscCalculator(build)
  local full = AI_METRICS[metric].full
  local evals = 0
  local function try(list)
    wipeTable(item.prefixes); wipeTable(item.suffixes)
    item.prefixes.limit, item.suffixes.limit = limits.Prefix, limits.Suffix
    for _, c in ipairs(list) do
      local key = c.type == "Prefix" and item.prefixes or item.suffixes
      key[#key + 1] = { modId = c.id, range = roll }
    end
    -- Empty affixes must be there as "None" (PoB's Craft reads every slot)
    for _, key in ipairs({ item.prefixes, item.suffixes }) do
      for i = #key + 1, key.limit do key[i] = { modId = "None" } end
    end
    item:Craft()
    evals = evals + 1
    local out
    if full then
      out = calcFunc({ repSlotName = slot, repItem = item }, true, { fullDPSOnly = true })
    else
      out = calcFunc({ repSlotName = slot, repItem = item }, false)
    end
    return metricOf(metric, out), out
  end

  -- Tiers of each family the base can roll at this item level, best first; the chosen quality picks one
  local families = {}
  for id, mod in pairs(item.affixes) do
    if (mod.type == "Prefix" or mod.type == "Suffix") and (mod.level or 0) <= ilvl and item:GetModSpawnWeight(mod) > 0 then
      local fam = mod.type .. ":" .. (mod.group or table.concat(mod.statOrder or {}, ","))
      families[fam] = families[fam] or {}
      table.insert(families[fam], id)
    end
  end
  local cands = {}
  for fam, ids in pairs(families) do
    table.sort(ids, function(x, y) return (item.affixes[x].level or 0) > (item.affixes[y].level or 0) end)
    local tier = math.min(wantTier, #ids)
    local id = ids[tier]
    local mod = item.affixes[id]
    cands[#cands + 1] = { id = id, fam = fam, type = mod.type, text = modText(mod), level = mod.level, affix = mod.affix, tier = tier, tiers = #ids }
  end
  table.sort(cands, function(x, y) return x.id < y.id end)

  local empty = try({})
  local current = metricOf(metric, base)
  for _, c in ipairs(cands) do c.alone = try({ c }) - empty end
  table.sort(cands, function(x, y) return x.alone > y.alone end)

  -- Build up the item, a few best singles of each kind at a time
  local POOL = tonumber(a.pool) or 10
  local chosen, used, value = {}, {}, empty
  local count = { Prefix = 0, Suffix = 0 }
  while count.Prefix < limits.Prefix or count.Suffix < limits.Suffix do
    local seen = { Prefix = 0, Suffix = 0 }
    local pick, pickValue
    for _, c in ipairs(cands) do
      if not used[c.fam] and count[c.type] < limits[c.type] and seen[c.type] < POOL then
        seen[c.type] = seen[c.type] + 1
        local list = {}
        for i, x in ipairs(chosen) do list[i] = x end
        list[#list + 1] = c
        local v = try(list)
        if not pickValue or v > pickValue then pick, pickValue = c, v end
      end
    end
    if not pick or pickValue <= value + math.abs(value) * 1e-6 then break end
    pick.gain = pickValue - value
    chosen[#chosen + 1] = pick
    used[pick.fam] = true
    count[pick.type] = count[pick.type] + 1
    value = pickValue
  end

  local final = try(chosen)
  -- Full calculation of the final item, for the list of what changes
  local out = calcFunc({ repSlotName = slot, repItem = item }, true)
  local raw = item:BuildRaw()
  -- Things the goal number does not show but that would make the item unusable as is
  local warnings = arr()
  local sp0, sp1 = num(base.SpiritUnreserved) or 0, num(out.SpiritUnreserved) or 0
  if sp1 < 0 and sp1 < sp0 then
    warnings[#warnings + 1] = string.format("Spirit: %d unreserved with this item (%d now). Some auras or buffs could not be kept up.", sp1, sp0)
  end
  for _, attr in ipairs({ "Str", "Dex", "Int" }) do
    local have, need = num(out[attr]) or 0, num(out["Req" .. attr]) or 0
    local wasMet = (num(base["Req" .. attr]) or 0) <= (num(base[attr]) or 0)
    if need > have and wasMet then
      warnings[#warnings + 1] = string.format("%s requirement not met: %d needed, %d with this item.", attr == "Str" and "Strength" or attr == "Dex" and "Dexterity" or "Intelligence", need, have)
    end
  end
  local function row(c)
    return { id = c.id, type = c.type, text = c.text, level = c.level, affix = c.affix, alone = c.alone, gain = c.gain, tier = c.tier, tiers = c.tiers }
  end
  local picked = arr()
  for _, c in ipairs(chosen) do picked[#picked + 1] = row(c) end
  local top = arr()
  for _, c in ipairs(cands) do
    if c.alone > 0 and #top < 30 then top[#top + 1] = row(c) end
  end
  return {
    base = a.base, slot = slot, metric = metric, metricLabel = AI_METRICS[metric].label, ilvl = ilvl, roll = roll, quality = quality,
    current = current, empty = empty, after = final, chosen = picked, singles = top,
    freePrefixes = limits.Prefix - count.Prefix, freeSuffixes = limits.Suffix - count.Suffix,
    candidates = #cands, evaluations = evals, seconds = os.clock() - t0,
    raw = raw, lines = compareLines(base, out), warnings = warnings,
  }
end

-- Matching an existing item's modifier lines to PoB's affix list, so a rare or magic item imported from the game
-- (or made outside PoB's crafting) can be edited with the same affix menus as a new item.

local function escapePattern(str)
  return (str:gsub("([%^%$%(%)%%%.%[%]%*%+%-%?])", "%%%1"))
end

-- Does `text` (a shown mod line, e.g. "+45 to maximum Life") come from `modLine` (e.g. "+(40-49) to maximum Life")?
-- Returns the position of the value inside the range (0..1), or nil.
local function matchModLine(modLine, text)
  local ranges, pat, pos = {}, "", 1
  for st, a, b, en in modLine:gmatch("()%((%-?[%d%.]+)%-(%-?[%d%.]+)%)()") do
    pat = pat .. escapePattern(modLine:sub(pos, st - 1)) .. "(%-?[%d%.]+)"
    ranges[#ranges + 1] = { tonumber(a), tonumber(b) }
    pos = en
  end
  if #ranges == 0 then return text == modLine and 0.5 or nil end
  pat = "^" .. pat .. escapePattern(modLine:sub(pos)) .. "$"
  local caps = { text:match(pat) }
  if #caps ~= #ranges then return nil end
  local frac
  for i, r in ipairs(ranges) do
    local v = tonumber(caps[i])
    local lo, hi = math.min(r[1], r[2]), math.max(r[1], r[2])
    if not v or v < lo - 1e-6 or v > hi + 1e-6 then return nil end
    if not frac and hi > lo then frac = (v - lo) / (hi - lo) end
  end
  return frac or 0.5
end

local BLOCKING_FLAGS = { "crafted", "custom", "fractured", "desecrated", "mutated", "enchant", "rune", "implicit" }

-- Turns a magic or rare item into a "crafted" one (prefixes and suffixes known) when every explicit line matches
-- an affix. Returns true when done; the item is left untouched otherwise.
local function toCrafted(item)
  if item.crafted or not item.affixes or not (item.rarity == "MAGIC" or item.rarity == "RARE") then return false end
  local texts = {}
  for _, l in ipairs(item.explicitModLines or {}) do
    for _, f in ipairs(BLOCKING_FLAGS) do if l[f] then return false end end
    local text = l.line
    if text:match("%(%-?[%d%.]+%-%-?[%d%.]+%)") then
      local ok, shown = pcall(itemLib.applyRange, text, l.range or (main and main.defaultItemAffixQuality) or 0.5, l.valueScalar)
      text = ok and shown or text
    end
    texts[#texts + 1] = text
  end
  if #texts == 0 then return false end
  -- Mods with several lines first (so their lines are not taken by single-line mods), then highest level first.
  local cands = {}
  for id, mod in pairs(item.affixes) do
    if (mod.type == "Prefix" or mod.type == "Suffix") and item:GetModSpawnWeight(mod) > 0 then cands[#cands + 1] = id end
  end
  table.sort(cands, function(x, y)
    local mx, my = item.affixes[x], item.affixes[y]
    if #mx ~= #my then return #mx > #my end
    if (mx.level or 0) ~= (my.level or 0) then return (mx.level or 0) > (my.level or 0) end
    return x < y
  end)
  local used, prefixes, suffixes = {}, {}, {}
  for _, id in ipairs(cands) do
    local mod = item.affixes[id]
    local hits, frac = {}, nil
    for k = 1, #mod do
      local found
      for i, t in ipairs(texts) do
        if not used[i] and not hits[i] then
          local f = matchModLine(mod[k], t)
          if f then found = i; frac = frac or f; break end
        end
      end
      if not found then hits = nil; break end
      hits[found] = true
    end
    if hits and next(hits) then
      local list = mod.type == "Prefix" and prefixes or suffixes
      list[#list + 1] = { modId = id, range = frac or 0.5 }
      for i in pairs(hits) do used[i] = true end
    end
  end
  for i = 1, #texts do if not used[i] then return false end end
  local limit = item.rarity == "MAGIC" and 1 or 3
  if #prefixes > limit or #suffixes > limit then return false end
  item.crafted = true
  item.prefixes = prefixes
  item.suffixes = suffixes
  item:BuildAndParseRaw()
  item:Craft()
  return true
end

-- Existing item: database unique, build item, or pasted text (game, trade site, PoB).
function S.craftFrom(a)
  local item
  if a.kind == "unique" then
    local m = mainObj()
    local src = m and m.uniqueDB and m.uniqueDB.list[a.key]
    if not src then error("Unknown unique: " .. tostring(a.key)) end
    item = new("Item"):Item(src.raw)
  elseif a.kind == "item" then
    local src = build.itemsTab.items[a.id]
    if not src then error("Unknown item") end
    item = new("Item"):Item(src:BuildRaw())
  else
    item = new("Item"):Item(a.raw or "")
    if not item.base then error("Item not recognised: copy the item in game or on the trade site with Ctrl+C, then paste it.") end
    item = fillUnique(item)
  end
  item:NormaliseQuality()
  item:BuildAndParseRaw()
  -- Build items and pasted items: make their affixes editable when PoB's affix list explains every line.
  local locked
  if a.kind ~= "unique" and (item.rarity == "MAGIC" or item.rarity == "RARE") and not item.crafted then
    local raw = item:BuildRaw()
    local ok, done = pcall(toCrafted, item)
    if not (ok and done) then
      item = new("Item"):Item(raw)
      item:NormaliseQuality()
      item:BuildAndParseRaw()
      locked = true
    end
  end
  craft = item
  craftSlot = a.slot
  local st = craftState(craft, craftSlot)
  st.affixesLocked = locked
  return st
end

-- Build item -> Craft simulator: base, item level, rarity and its prefixes / suffixes as affix ids of the base's pool
-- with the position of each value in its range. Lines no affix of the base explains are listed apart: the simulator
-- leaves them out (it says so).
function S.craftSimFrom(a)
  local src = build.itemsTab.items[a.id]
  if not src then error("Unknown item") end
  local item = new("Item"):Item(src:BuildRaw())
  item:NormaliseQuality()
  item:BuildAndParseRaw()
  if item.rarity == "UNIQUE" or item.rarity == "RELIC" then error("A unique item cannot be crafted on: only magic and rare items can.") end
  if not item.baseName or not baseOf(item.baseName) then error("Path of Building does not know this item's base") end
  local pool = S.craftPool({ base = item.baseName })
  local byId = {}
  for _, m in ipairs(pool.mods) do byId[m.id] = m end
  local base = newCraftItem(item.baseName, "RARE", "Craft")
  local excl = build.data.itemMods.Exclusive or {}
  local desecrated = build.data.itemMods.Desecrated or {}
  local function modOf(id) return (base.affixes and base.affixes[id]) or excl[id] or desecrated[id] end
  local mods, unknown = arr(), arr()
  local limits = item.rarity == "MAGIC" and { Prefix = 1, Suffix = 1 } or { Prefix = pool.prefixLimit, Suffix = pool.suffixLimit }
  local count = { Prefix = 0, Suffix = 0 }
  local function add(id, range, flags)
    local m = byId[id]
    if not m or count[m.type] >= (limits[m.type] or 0) then return false end
    count[m.type] = count[m.type] + 1
    mods[#mods + 1] = {
      id = id, range = range or 0.5, fractured = flags.fractured or nil, desecrated = flags.desecrated or m.desecratedOnly or nil,
      crafted = (flags.crafted or m.essenceOnly) or nil,
    }
    return true
  end
  if item.crafted and (#(item.prefixes or {}) + #(item.suffixes or {})) > 0 then
    -- Crafted in Path of Building: its affixes are known
    for _, key in ipairs({ "prefixes", "suffixes" }) do
      for _, affix in ipairs(item[key] or {}) do
        if affix.modId and affix.modId ~= "None" and not add(affix.modId, affix.range, { fractured = affix.fractured }) then
          local mod = modOf(affix.modId)
          unknown[#unknown + 1] = mod and modText(mod) or affix.modId
        end
      end
    end
    for _, l in ipairs(item.explicitModLines or {}) do
      if l.custom then unknown[#unknown + 1] = l.line end
    end
  else
    -- Imported or pasted: each shown line is matched to an affix (several-line affixes first, then the usual
    -- affixes before the ones only essences or bones give, then the highest level)
    local texts = {}
    for _, l in ipairs(item.explicitModLines or {}) do
      if not (l.rune or l.enchant or l.implicit) then
        local text = l.line
        if text:match("%(%-?[%d%.]+%-%-?[%d%.]+%)") then
          local ok, shown = pcall(itemLib.applyRange, text, l.range or 0.5, l.valueScalar)
          text = ok and shown or text
        end
        texts[#texts + 1] = { text = text, fractured = l.fractured, desecrated = l.desecrated, crafted = l.crafted }
      end
    end
    local cands = {}
    for _, m in ipairs(pool.mods) do
      if modOf(m.id) then cands[#cands + 1] = m.id end
    end
    local special = function(id) return (byId[id].essenceOnly or byId[id].desecratedOnly) and 1 or 0 end
    table.sort(cands, function(x, y)
      local mx, my = modOf(x), modOf(y)
      if #mx ~= #my then return #mx > #my end
      if special(x) ~= special(y) then return special(x) < special(y) end
      if (mx.level or 0) ~= (my.level or 0) then return (mx.level or 0) > (my.level or 0) end
      return x < y
    end)
    local used = {}
    for _, id in ipairs(cands) do
      local mod = modOf(id)
      local hits, frac, flags = {}, nil, {}
      for k = 1, #mod do
        local found
        for i, t in ipairs(texts) do
          if not used[i] and not hits[i] then
            local f = matchModLine(mod[k], t.text)
            if f then found = i; frac = frac or f; break end
          end
        end
        if not found then hits = nil; break end
        hits[found] = true
      end
      if hits and next(hits) then
        for i in pairs(hits) do
          flags.fractured = flags.fractured or texts[i].fractured
          flags.desecrated = flags.desecrated or texts[i].desecrated
          flags.crafted = flags.crafted or texts[i].crafted
        end
        if add(id, frac, flags) then
          for i in pairs(hits) do used[i] = true end
        end
      end
    end
    for i, t in ipairs(texts) do
      if not used[i] then unknown[#unknown + 1] = t.text end
    end
  end
  local slot = build.itemsTab:GetEquippedSlotForItem(src)
  local listType
  for _, t in ipairs(build.data.itemBaseTypeList) do
    for _, b in ipairs(build.data.itemBaseLists[t] or {}) do
      if b.name == item.baseName then listType = t break end
    end
    if listType then break end
  end
  local b = baseOf(item.baseName)
  -- Bases PoB hides are in no list: the list their type and subtype name
  listType = listType or (b.subType and (b.type .. ": " .. b.subType)) or b.type
  local req = b.req
  return {
    base = item.baseName, listType = listType, baseLevel = req and req.level or 0, rarity = item.rarity, ilvl = item.itemLevel, corrupted = item.corrupted or nil,
    name = item.title or item.name, mods = mods, unknown = unknown, slot = slot and slot.slotName or nil,
  }
end


-- An item copied in game (overlay "analyse" key): what it changes on the open build in each slot it fits,
-- computed by the engine (PoB's own calculator: the item replaces the one in that slot, nothing is kept).
local COMPARE_STATS = {
  { "fullDps", "Full DPS" }, { "mainDps", "Main skill DPS" }, { "ehp", "Effective hit pool" },
  { "Life", "Life" }, { "EnergyShield", "Energy shield" }, { "Mana", "Mana" }, { "Spirit", "Spirit" },
  { "Armour", "Armour" }, { "Evasion", "Evasion" },
  { "FireResist", "Fire resistance" }, { "ColdResist", "Cold resistance" }, { "LightningResist", "Lightning resistance" }, { "ChaosResist", "Chaos resistance" },
  { "Str", "Strength" }, { "Dex", "Dexterity" }, { "Int", "Intelligence" }, { "EffectiveMovementSpeedMod", "Movement speed" },
}
local function compareValue(key, o)
  if key == "fullDps" or key == "mainDps" or key == "ehp" then return metricOf(key, o) end
  return num(o[key]) or 0
end

-- Hard limits an item can break, the build with it (o) against the build before (b): a resistance falling under its
-- cap (chaos only when it was capped), an attribute short of a requirement, Spirit reservations over the Spirit.
-- "short" is how much is missing. The same check with the slot emptied says what a replacement has to bring.
local RESISTS = { "Fire", "Cold", "Lightning", "Chaos" }
local ATTRS = { { "Str", "Strength" }, { "Dex", "Dexterity" }, { "Int", "Intelligence" } }
local function warningsOf(o, b)
  local out = arr()
  for _, e in ipairs(RESISTS) do
    local m, mb = num(o["Missing" .. e .. "Resist"]) or 0, num(b["Missing" .. e .. "Resist"]) or 0
    if m > mb + 0.5 and (e ~= "Chaos" or mb < 0.5) then
      out[#out + 1] = { kind = "resist", stat = e .. " resistance", short = math.ceil(m - mb - 0.5), value = num(o[e .. "Resist"]) or 0 }
    end
  end
  for _, at in ipairs(ATTRS) do
    local need, have = num(o["Req" .. at[1]]) or 0, num(o[at[1]]) or 0
    local needB, haveB = num(b["Req" .. at[1]]) or 0, num(b[at[1]]) or 0
    if need > have and needB <= haveB then
      out[#out + 1] = { kind = "attribute", stat = at[2], short = need - have, value = have }
    end
  end
  local sp, spb = num(o.SpiritUnreserved), num(b.SpiritUnreserved)
  if sp and sp < 0 and not (spb and spb < 0) then
    out[#out + 1] = { kind = "spirit", stat = "Spirit", short = -sp, value = num(o.Spirit) or 0 }
  end
  return out
end

function S.itemCompare(a)
  local item = new("Item"):Item(a.raw or "")
  if not item.base then error("Item not recognised by Path of Building.") end
  item:NormaliseQuality()
  item:BuildAndParseRaw()
  local it = build.itemsTab
  local calcFunc = build.calcsTab:GetMiscCalculator()
  local before = calcFunc({}, true)
  local slots = arr()
  for _, slot in ipairs(it.orderedSlots) do
    local okS, shown = pcall(function() return slot:IsShown() end)
    if okS and shown and not slot.nodeId and it:IsItemValidForSlot(item, slot.slotName) then
      local after = calcFunc({ repSlotName = slot.slotName, repItem = item }, true)
      local cur = slot.selItemId and slot.selItemId ~= 0 and it.items[slot.selItemId]
      local stats = arr()
      for _, k in ipairs(COMPARE_STATS) do
        local b, n = compareValue(k[1], before), compareValue(k[1], after)
        if math.abs(n - b) > 1e-6 then stats[#stats + 1] = { key = k[1], label = k[2], before = b, after = n } end
      end
      slots[#slots + 1] = { slot = slot.slotName, current = cur and (cur.title or cur.name) or nil, stats = stats, warnings = warningsOf(after, before) }
    end
  end
  return { name = item.title or item.name, baseName = item.baseName, rarity = item.rarity, slots = slots }
end

-- Changes: affix (modId + position within the range), line value, quality, variant,
-- rarity, name, target slot.
function S.craftSet(a)
  local item = craft
  if not item then error("No item in progress") end
  if a.slot ~= nil then craftSlot = a.slot ~= "" and a.slot or nil end
  if a.name ~= nil and item.rarity == "RARE" then item.title = a.name; item:BuildAndParseRaw() end
  if a.rarity and a.rarity ~= item.rarity then
    item.rarity = a.rarity
    item.crafted = (a.rarity == "MAGIC" or a.rarity == "RARE") or nil
    if a.rarity == "RARE" and not item.title then item.title = "New item" end
    if a.rarity ~= "RARE" then item.title = nil end
    rebuild()
  end
  if a.quality ~= nil and item.base and item.base.quality ~= nil then
    item.quality = math.max(0, math.min(30, math.floor(a.quality)))
    rebuild()
  end
  if a.variant then
    item.variant = a.variant
    rebuild()
  end
  if a.baseVariant and item.baseList and item.baseList[a.baseVariant] then
    item.selectedBase = a.baseVariant
    item:NormaliseVariantSelections()
    rebuild()
  end
  if a.affix then
    local key = a.affix.kind == "prefix" and "prefixes" or "suffixes"
    item[key][a.affix.index] = { modId = a.affix.modId or "None", range = a.affix.range or 0.5 }
    item:Craft()
  end
  if a.lineValues then
    -- A fixed-value line: its numbers replaced in order, the rest of the text kept
    local list = a.lineValues.section == "implicit" and item.implicitModLines or item.explicitModLines
    local l = list[a.lineValues.index]
    if l and type(a.lineValues.values) == "table" then
      local k = 0
      l.line = l.line:gsub("%d+%.?%d*", function(n)
        k = k + 1
        local v = tonumber(a.lineValues.values[k])
        if not v then return n end
        return (v == math.floor(v)) and tostring(math.floor(v)) or string.format("%.2f", v):gsub("0+$", "")
      end)
      item:BuildAndParseRaw()
    end
  end
  if a.line then
    local list = a.line.section == "implicit" and item.implicitModLines or item.explicitModLines
    local l = list[a.line.index]
    if l then
      l.range = math.max(0, math.min(1, a.line.range))
      item:BuildAndParseRaw()
    end
  end
  return craftState(craft, craftSlot)
end

-- Possible affixes for a slot (prefix or suffix), grouped by family with their tiers.
function S.craftOptions(a)
  local item = craft
  if not item or not item.affixes then return arr() end
  local key = a.kind == "prefix" and "prefixes" or "suffixes"
  local affixType = a.kind == "prefix" and "Prefix" or "Suffix"
  local excludeGroups, extraTags = {}, {}
  for _, k in ipairs({ "prefixes", "suffixes" }) do
    for i = 1, (item[k].limit or (item.affixLimit / 2)) do
      if not (k == key and i == a.index) then
        local mod = item.affixes[item[k][i] and item[k][i].modId]
        if mod then
          if mod.group then excludeGroups[mod.group] = true end
          for _, tag in ipairs(mod.tags or {}) do extraTags[tag] = true end
        end
      end
    end
  end
  local families, order = {}, {}
  for id, mod in pairs(item.affixes) do
    if mod.type == affixType and not excludeGroups[mod.group] and item:GetModSpawnWeight(mod, extraTags) > 0 then
      local k = table.concat(mod.statOrder or {}, ",")
      local f = families[k]
      if not f then
        f = { ids = {}, first = mod }
        families[k] = f
        order[#order + 1] = k
      end
      table.insert(f.ids, id)
    end
  end
  local out = arr()
  for _, k in ipairs(order) do
    local f = families[k]
    table.sort(f.ids, function(x, y) return item.affixes[x].level < item.affixes[y].level end)
    out[#out + 1] = { label = familyLabel(item, f.ids), mods = familyMods(item, f.ids), order = (f.first.statOrder or {})[1] or 0 }
  end
  table.sort(out, function(x, y) if x.order ~= y.order then return x.order < y.order end return x.label < y.label end)
  return out
end

-- Adds the item in progress to the build (and equips it if a slot is given).
function S.craftCommit(a)
  if not craft then error("No item in progress") end
  return S.addItem({ raw = craft:BuildRaw(), slot = a.slot or craftSlot, replaceId = a.replaceId })
end

---------------------------------------------------------------------------
-- Skills (gem groups)
---------------------------------------------------------------------------

-- Gem icons: icon name -> PoB texture file (Data/Skills), layer, rectangle.
local gemIconIndex
local function gemIcon(ge)
  if not ge or not ge.icon then return nil end
  if not gemIconIndex then
    gemIconIndex = {}
    local files = {}
    for file in pairs(data.skillAssets and data.skillAssets.ddsCoords or {}) do
      if file:match("^gem%-icons") then files[#files + 1] = file end
    end
    -- The smallest size wins (64 px): enough for the interface
    table.sort(files, function(a, b) return tonumber(a:match("_(%d+)_")) > tonumber(b:match("_(%d+)_")) end)
    for _, file in ipairs(files) do
      for name, c in pairs(data.skillAssets.ddsCoords[file]) do
        if type(c) == "number" then gemIconIndex[name] = { file = file, layer = c }
        else gemIconIndex[name] = { file = file, layer = c[5] or 1, rect = arr({ c[1], c[2], c[3], c[4] }) } end
      end
    end
  end
  return gemIconIndex[ge.icon]
end

local function gemInfo(gem)
  local ge = gem.gemData and gem.gemData.grantedEffect or gem.grantedEffect
  return {
    icon = gemIcon(ge), tags = gem.gemData and gem.gemData.tagString or nil,
    gemType = gem.gemData and gem.gemData.gemType or nil,
    name = gem.nameSpec ~= "" and gem.nameSpec or (ge and ge.name) or "?",
    level = gem.level, quality = gem.quality or 0, count = gem.count or 1,
    enabled = gem.enabled ~= false, support = ge and ge.support or false,
    color = gem.color and codeToCss(gem.color) or nil,
    err = gem.errMsg, maxLevel = gem.gemData and gem.gemData.naturalMaxLevel or nil,
    reqLevel = gem.reqLevel, gemId = gem.gemId,
    fixed = (gem.fromItem or gem.fromTree) and true or nil,
    lineage = (gem.gemData and gem.gemData.tags and gem.gemData.tags.lineage) and true or nil,
  }
end

-- Weapon sets a group is used in (PoB's "Set 1" / "Set 2" boxes): locked for skills granted by a weapon,
-- both for skills reserving Spirit, and "valid" says if the weapons of that set can use the skill.
local function weaponSetsOf(g)
  local st = build.skillsTab
  local okL, locked = pcall(st.IsSocketGroupWeaponSetLocked, st, g)
  local function valid(set)
    if g.forcedBoth or (okL and locked) then return true end
    local ok, v = pcall(st.IsSocketGroupWeaponSetValid, st, g, set)
    return not ok or v ~= false
  end
  return {
    set1 = g.set1 ~= false, set2 = g.set2 ~= false, set3 = g.set3 ~= false, count = weaponSetCount(),
    locked = okL and locked and true or false, forcedBoth = g.forcedBoth and true or false,
    valid1 = valid(1), valid2 = valid(2), valid3 = valid(3),
  }
end

function S.skills()
  local st = build.skillsTab
  local groups = arr()
  for i, g in ipairs(st.socketGroupList) do
    local gems = arr()
    for _, gem in ipairs(g.gemList) do gems[#gems + 1] = gemInfo(gem) end
    local active = arr()
    for _, s in ipairs(g.displaySkillList or {}) do
      local ok, name = pcall(build.calcsTab.calcs.getActiveSkillDisplayName, s)
      active[#active + 1] = ok and name or (s.activeEffect and s.activeEffect.grantedEffect.name) or "?"
    end
    groups[#groups + 1] = {
      index = i, label = g.label or "", displayLabel = strip(g.displayLabel or ""),
      enabled = g.enabled ~= false, fullDPS = g.includeInFullDPS and true or false,
      source = g.source, slot = g.slot, mainActive = g.mainActiveSkill or 1,
      gems = gems, activeSkills = active,
      weaponSets = weaponSetsOf(g),
    }
  end
  -- Main skill options (part, stat set, stages, minions)
  local main = { group = build.mainSocketGroup }
  local g = st.socketGroupList[build.mainSocketGroup]
  if g and g.displaySkillList and g.displaySkillList[1] then
    local skill = g.displaySkillList[g.mainActiveSkill or 1] or g.displaySkillList[1]
    local eff = skill.activeEffect
    local src = eff.srcInstance
    main.skill = g.mainActiveSkill or 1
    local sets = arr()
    for i, ss in ipairs(eff.grantedEffect.statSets or {}) do sets[#sets + 1] = { index = i, label = ss.label or ("Set " .. i) } end
    main.statSets = sets
    main.statSet = src.statSet and src.statSet[eff.grantedEffect.id] or 1
    if eff.grantedEffect.parts and #eff.grantedEffect.parts > 1 then
      local parts = arr()
      for i, p in ipairs(eff.grantedEffect.parts) do parts[#parts + 1] = { index = i, label = p.name } end
      main.parts = parts
      main.part = src.skillPart or 1
    end
    local flags = eff.statSet and eff.statSet.skillFlags or {}
    if flags.multiStage or (eff.grantedEffect.parts and eff.grantedEffect.parts[src.skillPart or 1] and eff.grantedEffect.parts[src.skillPart or 1].stages) then
      main.stages = src.skillStageCount or (skill.skillData and skill.skillData.stagesMin) or 1
    end
    local minionList = skill.minionList or eff.grantedEffect.minionList
    if minionList and minionList[1] then
      local minions = arr()
      for _, id in ipairs(minionList) do
        local m = build.data.minions[id]
        if m then minions[#minions + 1] = { id = id, name = m.name } end
      end
      main.minions = minions
      main.minion = src.skillMinion or (minions[1] and minions[1].id)
      if skill.minion and skill.minion.activeSkillList then
        local ms = arr()
        for i, s in ipairs(skill.minion.activeSkillList) do ms[#ms + 1] = { index = i, label = s.activeEffect.grantedEffect.name } end
        main.minionSkills = ms
        main.minionSkill = src.skillMinionSkill or 1
      end
    end
  end
  return { groups = groups, main = main }
end

-- DPS of each group if it were the main skill (computed by the engine).
-- Skill types that can deal damage (directly, over time, through minions, totems, traps or mines).
local DAMAGING = { "Attack", "Damage", "DamageOverTime", "Minion", "CreatesMinion", "SummonsTotem", "Trapped", "RemoteMined", "RangedAttack" }
local function skillDealsDamage(skill)
  local types = skill.skillTypes or (skill.activeEffect and skill.activeEffect.grantedEffect and skill.activeEffect.grantedEffect.skillTypes)
  if not types then return true end
  for _, name in ipairs(DAMAGING) do
    local t = SkillType[name]
    if t and types[t] then return true end
  end
  return false
end

-- DPS of a whole group, with an override (an item swapped, an extra node…): every skill of it that deals damage,
-- added up (a meta gem and the spells it casts, Comet triggered by Cast on Dodge, a unique granting a second skill).
-- Triggered skills have their hit rate in TotalDPS only, which is what PoB's Full DPS counts; other skills have the
-- larger CombinedDPS (hit + ignite, poison…).
local function groupTotal(calcFunc, i, override, perSkill)
  local g = build.skillsTab.socketGroupList[i]
  if not g or g.enabled == false or not g.displaySkillList then return nil end
  local saved = g.mainActiveSkill
  local total
  for k, skill in ipairs(g.displaySkillList) do
    if skillDealsDamage(skill) then
      g.mainActiveSkill = k
      local o = {}
      for key, v in pairs(override or {}) do o[key] = v end
      o.mainSocketGroup = i
      local ok, out = pcall(calcFunc, o, false)
      if ok and out then
        local own = math.max(num(out.CombinedDPS) or 0, num(out.TotalDPS) or 0)
        local minion = type(out.Minion) == "table" and math.max(num(out.Minion.CombinedDPS) or 0, num(out.Minion.TotalDPS) or 0) or 0
        total = (total or 0) + own + minion
        if perSkill then
          local ge = skill.activeEffect and skill.activeEffect.grantedEffect
          perSkill[#perSkill + 1] = { name = ge and ge.name or ("Skill " .. k), dps = own + minion }
        end
      end
    end
  end
  g.mainActiveSkill = saved
  return total
end

-- Share of PoB's Full DPS that comes from group i, computed by PoB itself: its Full DPS with only this group ticked,
-- without the ailments PoB counts once for the whole build (Best Ignite, Bleed, Poison… : the strongest of all
-- skills) nor culling (a multiplier of the total). Hits, impale, decay and stacking DoTs add up between groups, so
-- the shares plus the build's "Best" lines and culling make the build's Full DPS.
local function fullDpsShare(i)
  local list = build.skillsTab.socketGroupList
  local saved = {}
  for k, g in ipairs(list) do
    saved[k] = g.includeInFullDPS
    g.includeInFullDPS = (k == i) and saved[k] or false
  end
  local ok, res = pcall(build.calcsTab.calcs.calcFullDPS, build, "CALCULATOR", {}, {})
  for k, g in ipairs(list) do g.includeInFullDPS = saved[k] end
  if not ok or type(res) ~= "table" then return nil end
  local share = 0
  for _, s in ipairs(res.skills or {}) do
    if not s.name:match("^Best ") and s.name ~= "Full Culling DPS" then share = share + (s.dps or 0) * (s.count or 1) end
  end
  return share
end

-- DPS of each group as PoB counts it (player + minions). Each group is a full calculation, so groups that cannot
-- deal damage (auras, buffs, utility) are skipped, and `a.index` computes a single group so the front can ask for
-- them one by one without blocking the engine for the whole build.
function S.skillDps(a)
  local calcFunc = build.calcsTab:GetMiscCalculator(build)
  local out = arr()
  for i in ipairs(build.skillsTab.socketGroupList) do
    if not (a and a.index) or a.index == i then
      local g = build.skillsTab.socketGroupList[i]
      local full = g.includeInFullDPS and g.enabled ~= false and fullDpsShare(i) or nil
      out[#out + 1] = { index = i, dps = groupTotal(calcFunc, i), full = full }
    end
  end
  return out
end

---------------------------------------------------------------------------
-- Dummy: a rotation on a training dummy. The page lists the damaging skills (each variant: "Firebolts" =
-- Fire-Infused…), and asks the engine for each step: damage per use, use time, cooldown, ailments. The page only
-- adds these up along the fight; every number comes from the engine.
---------------------------------------------------------------------------

-- Skill of the main env matching group g's k-th displayed skill (triggered or not)
local function envSkill(g, ge)
  local env = build.calcsTab.mainEnv
  for _, s in ipairs(env and env.player.activeSkillList or {}) do
    if s.socketGroup == g and s.activeEffect and s.activeEffect.grantedEffect == ge then return s end
  end
end

-- Infusions the engine knows as a Configuration option of one skill (Arc's "Lightning Infused?"): var and label
local function configInfusion(skillName)
  local okList, list = pcall(require, "Modules.ConfigOptions")
  for _, v in ipairs(okList and list or {}) do
    if v.type == "check" and v.var and v.label and v.label:match("Infused") and v.ifSkill and not v.ifOption then
      local names = type(v.ifSkill) == "table" and v.ifSkill or { v.ifSkill }
      for _, n in ipairs(names) do
        if n == skillName then return { var = v.var, label = (v.label:gsub("%?$", ""):gsub(" Infused", "-Infused")) } end
      end
    end
  end
end

-- Configuration options the dummy may set for one step only (infusions above, the Combo count)
local function dummyVarAllowed(var)
  if var == "multiplierCombo" then return true end
  local okList, list = pcall(require, "Modules.ConfigOptions")
  for _, v in ipairs(okList and list or {}) do
    if v.var == var then return v.type == "check" and v.label ~= nil and v.label:match("Infused") ~= nil end
  end
  return false
end

function S.dummySkills()
  local out = arr()
  local env = build.calcsTab.mainEnv
  local usesCombo = env and env.multipliersUsed and env.multipliersUsed.ComboStacks and true or false
  for i, g in ipairs(build.skillsTab.socketGroupList) do
    if g.enabled ~= false and g.displaySkillList then
      for k, skill in ipairs(g.displaySkillList) do
        local ge = skill.activeEffect and skill.activeEffect.grantedEffect
        if ge and skillDealsDamage(skill) then
          local sets = arr()
          local infused = arr()
          for n, set in ipairs(ge.statSets or {}) do
            sets[#sets + 1] = { index = n, label = set.label or ("Variant " .. n) }
            -- An infused variant replaces the skill's base use when an infusion is consumed (Cold-Infused Spark…)
            if n > 1 and set.label and set.label:match("Infused") then infused[#infused + 1] = { index = n, label = set.label } end
          end
          local es = envSkill(g, ge)
          local triggered = es and (es.triggeredBy ~= nil or (es.skillData and es.skillData.triggered) or (es.skillFlags and es.skillFlags.triggered)) or false
          local okName, name = pcall(build.calcsTab.calcs.getActiveSkillDisplayName, skill)
          out[#out + 1] = {
            group = i, skill = k, name = okName and name or ge.name, groupLabel = strip(g.displayLabel or g.label or ""),
            statSets = sets, triggered = triggered and true or false, fullDPS = g.includeInFullDPS and true or false,
            infused = #infused > 0 and infused or nil, infusionOption = configInfusion(ge.name), combo = usesCombo or nil,
          }
        end
      end
    end
  end
  return out
end

-- Numbers of one rotation step: group a.group, skill a.skill, variant a.statSet.
function S.dummyStep(a)
  local g = build.skillsTab.socketGroupList[a.group]
  if not g then error("Unknown group: " .. tostring(a.group)) end
  local skill = g.displaySkillList and g.displaySkillList[a.skill]
  if not skill then error("Unknown skill") end
  local ge = skill.activeEffect.grantedEffect
  local src = skill.activeEffect.srcInstance
  local savedMain = g.mainActiveSkill
  local savedSet = src and src.statSet and src.statSet[ge.id]
  g.mainActiveSkill = a.skill
  if src and a.statSet then
    src.statSet = src.statSet or {}
    src.statSet[ge.id] = a.statSet
  end
  -- Configuration of this step only (infused or not, Combo count), put back right after
  local input = build.configTab.configSets[build.configTab.activeConfigSetId].input
  local savedInput, changed = {}, false
  for var, val in pairs(type(a.config) == "table" and a.config or {}) do
    if dummyVarAllowed(var) then
      savedInput[var] = { input[var] }
      if var == "multiplierCombo" then input[var] = math.max(0, math.floor(tonumber(val) or 0)) else input[var] = val and true or false end
      changed = true
    end
  end
  if changed then build.configTab:BuildModList() end
  local ok, o = pcall(function()
    local calcFunc = build.calcsTab:GetMiscCalculator(build)
    return calcFunc({ mainSocketGroup = a.group }, false)
  end)
  g.mainActiveSkill = savedMain
  if src and a.statSet then src.statSet[ge.id] = savedSet end
  if changed then
    for var, v in pairs(savedInput) do input[var] = v[1] end
    build.configTab:BuildModList()
  end
  if not ok then error(o) end
  local speed = num(o.HitSpeed) or num(o.Speed) or 0
  local total = num(o.TotalDPS) or 0
  local minion = type(o.Minion) == "table" and (num(o.Minion.TotalDPS) or 0) or 0
  -- One use: the skill's cast time before its cooldown limits it (CastRate), else its rate
  local rate = num(o.CastRate) or num(o.Speed) or 0
  return {
    damage = speed > 0 and total / speed or 0,
    time = rate > 0 and 1 / rate or nil,
    hitDps = total, minionDps = minion > 0 and minion or nil,
    cooldown = num(o.Cooldown),
    ignite = num(o.IgniteDPS), bleed = num(o.BleedDPS), poison = num(o.PoisonDPS),
    dot = num(o.TotalDot),
  }
end

local function processGroup(g)
  build.skillsTab:ProcessSocketGroup(g)
  undo(build.skillsTab)
  recalc()
  return { ok = true }
end

local function group(i)
  local g = build.skillsTab.socketGroupList[i]
  if not g then error("Unknown group: " .. tostring(i)) end
  return g
end

function S.setMainSkill(a)
  if a.group then
    build.mainSocketGroup = a.group
    -- The per-type damage of the Calcs summary comes from PoB's Calcs mode, which has its own skill choice:
    -- it follows the main skill, or the summary would show another skill's damage
    build.calcsTab.input.skill_number = a.group
  end
  local g = build.skillsTab.socketGroupList[build.mainSocketGroup]
  if g then
    if a.skill then g.mainActiveSkill = a.skill end
    local skill = g.displaySkillList and g.displaySkillList[g.mainActiveSkill or 1]
    if skill then
      local eff = skill.activeEffect
      local src = eff.srcInstance
      if a.statSet then
        src.statSet = src.statSet or {}
        src.statSet[eff.grantedEffect.id] = a.statSet
      end
      if a.part then src.skillPart = a.part end
      if a.stages then src.skillStageCount = a.stages end
      if a.minion then
        src.skillMinion, src.skillMinionCalcs = a.minion, a.minion
        local md = build.data.minions and build.data.minions[a.minion]
        local label = md and md.name
        if label and src.nameSpec then
          if src.nameSpec:match("^Spectre:") then
            src.nameSpec = "Spectre: " .. label
          elseif src.nameSpec:match("^Companion:") then
            src.nameSpec = "Companion: " .. label
          end
        end
      end
      if a.minionSkill then src.skillMinionSkill = a.minionSkill end
    end
    -- PoB's Calcs mode keeps its own copy of each choice (active skill, effect, part, stages, minion skill):
    -- the same skill everywhere, so the Calcs page shows the numbers of the skill picked
    g.mainActiveSkillCalcs = g.mainActiveSkill
    if skill then
      local eff = skill.activeEffect
      local src = eff.srcInstance
      if src.statSet and src.statSet[eff.grantedEffect.id] then
        src.statSetCalcs = src.statSetCalcs or {}
        src.statSetCalcs[eff.grantedEffect.id] = src.statSet[eff.grantedEffect.id]
      end
      src.skillPartCalcs = src.skillPart
      src.skillStageCountCalcs = src.skillStageCount
      src.skillMinionSkillCalcs = src.skillMinionSkill
    end
  end
  build.modFlag = true
  recalc()
  return { ok = true }
end

function S.setGroup(a)
  local g = group(a.index)
  if a.enabled ~= nil then g.enabled = a.enabled end
  if a.fullDPS ~= nil then g.includeInFullDPS = a.fullDPS end
  if a.label ~= nil then g.label = a.label end
  -- Weapon sets: at least one stays on, and locked groups keep theirs
  if a.set1 ~= nil or a.set2 ~= nil or a.set3 ~= nil then
    local st = build.skillsTab
    local okL, locked = pcall(st.IsSocketGroupWeaponSetLocked, st, g)
    if (okL and locked) or g.forcedBoth then error("The weapon sets of this skill are fixed by its source.") end
    local s1 = a.set1 == nil and g.set1 ~= false or a.set1 == true
    local s2 = a.set2 == nil and g.set2 ~= false or a.set2 == true
    local s3 = a.set3 == nil and g.set3 ~= false or a.set3 == true
    if not s1 and not s2 and not (s3 and weaponSetCount() == 3) then error("A skill must be used in at least one weapon set.") end
    g.set1, g.set2, g.set3 = s1, s2, s3
  end
  return processGroup(g)
end

function S.addGroup(a)
  local st = build.skillsTab
  local text = a and a.text
  local made
  if text and text:match("%S") then
    -- PoB expects "Name lvl/qual  count": add the count if it is missing. Its parser only takes names made of
    -- letters, spaces, apostrophes and colons: the others ("Ice-Tipped Arrows", "Kelari, the Tainted Sands")
    -- are added here after its paste.
    local lines, odd = {}, {}
    for line in text:gmatch("[^\r\n]+") do
      line = line:gsub("%s+$", "")
      local name, lvl, q = line:match("^(.-)%s+(%d+)/(%d+)")
      if name and name:find("[^ %a':]") and not line:match("^skillId:") then
        odd[#odd + 1] = { name = name, level = tonumber(lvl), quality = tonumber(q) }
      else
        if line:match("%s%d+/%d+$") then line = line .. "  1" end
        lines[#lines + 1] = line
      end
    end
    local before = #st.socketGroupList
    if #lines > 0 then st:PasteSocketGroup(table.concat(lines, "\n")) end
    if #st.socketGroupList > before then
      made = st.socketGroupList[#st.socketGroupList]
    elseif #odd > 0 then
      made = { label = (a and a.label) or "", enabled = true, gemList = {} }
      table.insert(st.socketGroupList, made)
    end
    for _, o in ipairs(odd) do
      local _, gemData = st:FindSkillGem(o.name)
      if gemData then
        table.insert(made.gemList, {
          nameSpec = gemData.name, gemId = gemData.id, skillId = gemData.grantedEffectId,
          level = o.level, quality = o.quality, enabled = true, enableGlobal1 = true, enableGlobal2 = true,
          count = 1, corrupted = false, corruptLevel = 0,
        })
      end
    end
    if made and #made.gemList == 0 then
      for i, g in ipairs(st.socketGroupList) do if g == made then table.remove(st.socketGroupList, i) break end end
      made = nil
    end
    if not made then error("No gem recognised. Expected format: \"Fireball 20/0\", one gem per line.") end
    st:ProcessSocketGroup(made)
  else
    made = { label = (a and a.label) or "", enabled = true, gemList = {} }
    table.insert(st.socketGroupList, made)
    st:ProcessSocketGroup(made)
  end
  if #st.socketGroupList == 1 then build.mainSocketGroup = 1 end
  undo(st)
  recalc()
  -- groups granted by items or the tree can be added after it during the calculation: find it again
  for i, g in ipairs(st.socketGroupList) do
    if g == made then return { index = i } end
  end
  return { index = #st.socketGroupList }
end

function S.deleteGroup(a)
  local st = build.skillsTab
  local g = group(a.index)
  if g.source then error("This group comes from an item or the tree: it cannot be deleted.") end
  table.remove(st.socketGroupList, a.index)
  if build.mainSocketGroup > a.index or build.mainSocketGroup > #st.socketGroupList then
    build.mainSocketGroup = math.max(1, build.mainSocketGroup - 1)
  end
  local ct = build.calcsTab
  if ct.input.skill_number and ct.input.skill_number > a.index then ct.input.skill_number = ct.input.skill_number - 1 end
  undo(st)
  recalc()
  return { ok = true }
end

function S.addGem(a)
  local st = build.skillsTab
  local g = group(a.group)
  local gemData = a.gemId and build.data.gems[a.gemId]
  if not gemData then
    local err
    err, gemData = st:FindSkillGem(a.name or "")
    if not gemData then error(err or "Unknown gem") end
  end
  local gem = {
    nameSpec = gemData.name, gemId = gemData.id, skillId = gemData.grantedEffectId,
    level = 1, quality = 0, enabled = true, enableGlobal1 = true, enableGlobal2 = true,
    count = 1, corrupted = false, corruptLevel = 0,
  }
  table.insert(g.gemList, gem)
  gem.level = a.level or st:ProcessGemLevel(gemData)
  if a.level == nil and gemData.grantedEffect.support then gem.level = math.min(gem.level, gemData.naturalMaxLevel or gem.level) end
  return processGroup(g)
end

function S.setGem(a)
  local g = group(a.group)
  local gem = g.gemList[a.gem]
  if not gem then error("Unknown gem") end
  if a.level ~= nil then gem.level = math.max(1, math.floor(a.level)) end
  if a.quality ~= nil then gem.quality = math.max(0, math.floor(a.quality)) end
  if a.enabled ~= nil then gem.enabled = a.enabled end
  if a.count ~= nil then gem.count = math.max(1, math.floor(a.count)) end
  return processGroup(g)
end

function S.removeGem(a)
  local g = group(a.group)
  table.remove(g.gemList, a.gem)
  return processGroup(g)
end

-- Gem list (for search on the Skills page).
local gemCache
-- Preview of a gem change (replacement at position `gem`, or addition if `gem` is absent):
-- computed by PoB's calculator, the build is not modified (like PoB's gem menu).
function S.gemPreview(a)
  local g = group(a.group)
  local gemData = build.data.gems[a.gemId]
  if not gemData then error("Unknown gem") end
  local calcFunc, base = build.calcsTab:GetMiscCalculator(build)
  local list = g.gemList
  local index = a.gem or (#list + 1)
  local old = list[index]
  local saved
  if old then
    saved = { gemData = old.gemData, level = old.level, displayEffect = old.displayEffect }
  else
    list[index] = {
      level = 1, quality = build.skillsTab.defaultGemQuality or 0, count = 1, enabled = true,
      enableGlobal1 = true, enableGlobal2 = true, gemId = gemData.id, nameSpec = gemData.name, skillId = gemData.grantedEffectId,
    }
  end
  local inst = list[index]
  inst.level = build.skillsTab:ProcessGemLevel(gemData)
  inst.gemData = gemData
  inst.displayEffect = nil
  local ok, out = pcall(calcFunc, nil, false)
  -- DPS of the whole group the gem goes in (every skill of it: a meta gem's triggered spells too)
  local okG, after = pcall(groupTotal, calcFunc, a.group, nil)
  if saved then
    inst.gemData, inst.level, inst.displayEffect = saved.gemData, saved.level, saved.displayEffect
  else
    list[index] = nil
  end
  if not ok then error(out) end
  local okB, before = pcall(groupTotal, calcFunc, a.group, nil)
  local function dps(o)
    return (num(o.CombinedDPS) or 0) + (type(o.Minion) == "table" and (num(o.Minion.CombinedDPS) or 0) or 0)
  end
  return {
    lines = compareLines(base, out),
    dpsBefore = okB and before or dps(base),
    dpsAfter = okG and after or dps(out),
  }
end

-- Gems worth measuring for a group: the supports that can support at least one of its active skills (PoB's own
-- rule, calcLib.canGrantedEffectSupportActiveSkill: skill types, exclusions…), and the active gems. "Rank by DPS"
-- measures these instead of the first gems of the alphabet.
function S.gemCandidates(a)
  local g = group(a.group)
  local env = build.calcsTab.mainEnv
  local skills = {}
  for _, s in ipairs(env and env.player.activeSkillList or {}) do
    if s.socketGroup == g then skills[#skills + 1] = s end
  end
  local out = arr()
  for id, gem in pairs(build.data.gems) do
    local ge = gem.grantedEffect
    if ge and ge.support then
      for _, s in ipairs(skills) do
        local ok, fits = pcall(calcLib.canGrantedEffectSupportActiveSkill, ge, s)
        if ok and fits then
          out[#out + 1] = id
          break
        end
      end
    elseif ge then
      out[#out + 1] = id
    end
  end
  return out
end

-- Replaces gem `gem` of the group with another one (level and quality kept if possible).
function S.replaceGem(a)
  local st = build.skillsTab
  local g = group(a.group)
  local gem = g.gemList[a.gem]
  if not gem then error("Unknown gem slot") end
  local gemData = build.data.gems[a.gemId]
  if not gemData then error("Unknown gem") end
  gem.nameSpec, gem.gemId, gem.skillId = gemData.name, gemData.id, gemData.grantedEffectId
  gem.gemData = nil
  gem.level = st:ProcessGemLevel(gemData)
  if gemData.grantedEffect.support then gem.level = math.min(gem.level, gemData.naturalMaxLevel or gem.level) end
  return processGroup(g)
end

---------------------------------------------------------------------------
-- Loadouts (as in PoB: tree + items + gems + configuration sharing the same name)
-- and the sets of each tab.
---------------------------------------------------------------------------

local function setsOf(orderList, sets, activeId)
  local out = arr()
  for _, id in ipairs(orderList) do
    local s = sets[id]
    if s then out[#out + 1] = { id = id, title = s.title or "Default", active = id == activeId } end
  end
  return out
end

---------------------------------------------------------------------------
-- Undo / redo over the whole build: a copy of the build (PoB's own save format) is kept before each change.
-- Notes are left out: they keep what was typed (the text box has its own undo).
---------------------------------------------------------------------------

local undoStack, redoStack = {}, {}
local UNDO_MAX = 50

local function historyState()
  return {
    undo = #undoStack, redo = #redoStack,
    undoLabel = undoStack[#undoStack] and undoStack[#undoStack].label or nil,
    redoLabel = redoStack[#redoStack] and redoStack[#redoStack].label or nil,
  }
end

local function snapshotNow(label)
  return { xml = build:SaveDB("undo"), name = build.buildName, label = label }
end

local function restore(snap)
  local edit = build.notesTab and build.notesTab.controls.edit
  local notes = edit and edit.buf
  loadBuildFromXML(snap.xml, snap.name)
  local edit2 = build.notesTab and build.notesTab.controls.edit
  if notes and edit2 then edit2:SetText(notes) end
end

-- Before a change: keeps the build as it is now.
function S.snapshot(a)
  local snap = snapshotNow(a and a.label or "Change")
  snap.redo = redoStack -- given back if the change fails
  undoStack[#undoStack + 1] = snap
  if #undoStack > UNDO_MAX then table.remove(undoStack, 1) end
  redoStack = {}
  return historyState()
end

-- The change failed: forget the copy taken for it and give back the redo history.
function S.snapshotDrop()
  local snap = table.remove(undoStack)
  if snap and snap.redo then redoStack = snap.redo end
  return historyState()
end

---------------------------------------------------------------------------
-- Build tabs: one build is loaded at a time; the others wait here as PoB saves them, each with its own undo history.
---------------------------------------------------------------------------

local parkedTabs = {}

-- Puts the loaded build aside under the tab's id.
function S.tabPark(a)
  parkedTabs[a.id] = { xml = build:SaveDB("tab"), name = build.buildName, undo = undoStack, redo = redoStack }
  undoStack, redoStack = {}, {}
  return { ok = true }
end

-- Loads a tab put aside, with its undo history.
function S.tabActivate(a)
  local t = parkedTabs[a.id]
  if not t then error("This tab's build is not in memory any more") end
  parkedTabs[a.id] = nil
  loadBuildFromXML(t.xml, t.name)
  undoStack, redoStack = t.undo or {}, t.redo or {}
  return historyState()
end

function S.tabDrop(a)
  parkedTabs[a.id] = nil
  return { ok = true }
end

-- A tab put aside, as PoB XML (to show it in the second engine, split view).
function S.tabXml(a)
  local t = parkedTabs[a.id]
  if not t then error("This tab's build is not in memory any more") end
  return { xml = t.xml, name = t.name }
end

-- Replaces a tab put aside by a newer copy (edited in the split view's second engine). Its undo history is kept:
-- the edits made there are one step back from it.
function S.tabPut(a)
  local t = parkedTabs[a.id]
  if not t then error("This tab's build is not in memory any more") end
  if a.xml ~= t.xml then
    t.undo = t.undo or {}
    t.undo[#t.undo + 1] = { xml = t.xml, name = t.name, label = "Changes in the split view" }
    if #t.undo > UNDO_MAX then table.remove(t.undo, 1) end
    t.redo = {}
    t.xml = a.xml
  end
  return { ok = true }
end

-- The loaded build as PoB XML, and its name.
function S.buildXml()
  return { xml = build:SaveDB("tab"), name = build.buildName }
end

function S.undo()
  local snap = table.remove(undoStack)
  if not snap then error("Nothing to undo") end
  redoStack[#redoStack + 1] = snapshotNow(snap.label)
  restore(snap)
  return historyState()
end

function S.redo()
  local snap = table.remove(redoStack)
  if not snap then error("Nothing to redo") end
  undoStack[#undoStack + 1] = snapshotNow(snap.label)
  restore(snap)
  return historyState()
end

-- Another build was opened: its history starts empty.
function S.historyReset()
  undoStack, redoStack = {}, {}
  return historyState()
end

---------------------------------------------------------------------------
-- Build notes (PoB's Notes tab: text with ^ colour codes, saved in the build file)
---------------------------------------------------------------------------

function S.notes()
  local edit = build.notesTab and build.notesTab.controls.edit
  local text = edit and edit.buf or ""
  return { text = text, segs = segs(text) }
end

function S.setNotes(a)
  local edit = build.notesTab and build.notesTab.controls.edit
  if not edit then error("This build has no notes") end
  edit:SetText(tostring(a and a.text or ""))
  build.modFlag = true
  return { ok = true }
end

function S.loadouts()
  build:SyncLoadouts(true)
  local list = arr()
  local active
  -- PoB names a loadout whose tree is from an older version "[0_1] Name", and then cannot tell which one is
  -- active: match it on the active tree's name with that prefix
  local spec = build.treeTab.specList[build.treeTab.activeSpec]
  local title = spec and spec.title or "Default"
  local shown = spec and spec.treeVersion ~= latestTreeVersion and treeVersions[spec.treeVersion]
    and ("[" .. treeVersions[spec.treeVersion].display .. "] " .. title) or title
  for i, v in ipairs(build.controls.buildLoadouts.list or {}) do
    if type(v) == "string" and not v:match("^%^7%^7") and v ~= "No Loadouts" then
      list[#list + 1] = v
      if build.controls.buildLoadouts.selIndex == i then active = v end
    end
  end
  if not active then
    for _, v in ipairs(list) do
      if v == shown then active = v break end
    end
  end
  local trees = arr()
  for i, spec in ipairs(build.treeTab.specList) do
    -- a tree from an older version is marked like PoB does ("[0_1] Default"): two trees can share a name after a convert
    local old = spec.treeVersion ~= latestTreeVersion and treeVersions[spec.treeVersion]
    trees[#trees + 1] = { id = i, title = (old and ("[" .. old.display .. "] ") or "") .. (spec.title or "Default"), active = i == build.treeTab.activeSpec }
  end
  return {
    loadouts = list,
    active = active,
    trees = trees,
    items = setsOf(build.itemsTab.itemSetOrderList, build.itemsTab.itemSets, build.itemsTab.activeItemSetId),
    skills = setsOf(build.skillsTab.skillSetOrderList, build.skillsTab.skillSets, build.skillsTab.activeSkillSetId),
    configs = setsOf(build.configTab.configSetOrderList, build.configTab.configSets, build.configTab.activeConfigSetId),
  }
end

-- Activates a loadout, or creates one (copy of the active loadout if `copy`, otherwise empty).
function S.setLoadout(a)
  if a.new then
    local name = a.new
    if a.copy and a.from then build:CopyLoadout(a.from, name) else build:NewLoadout(name) end
  elseif a.name then
    local l = build:GetLoadoutByName(a.name)
    if not l then error("Unknown loadout: " .. tostring(a.name)) end
    build:SetActiveLoadout(l)
  end
  build.buildFlag = true
  recalc()
  return { ok = true }
end

-- Switches the active set of a tab: kind = "tree" | "skills" | "config" (items go through setItemSet).
function S.setSet(a)
  if a.kind == "tree" then
    if a.new then
      local spec = build.treeTab:CopyTree(build.treeTab.activeSpec, a.new)
      build.treeTab:SetActiveSpec(#build.treeTab.specList)
    else
      build.treeTab:SetActiveSpec(a.id)
    end
  elseif a.kind == "skills" then
    if a.new then
      local set = build.skillsTab:CopySkillSet(build.skillsTab.activeSkillSetId, a.new)
      build.skillsTab:SetActiveSkillSet(set.id)
    else
      build.skillsTab:SetActiveSkillSet(a.id)
    end
  elseif a.kind == "config" then
    if a.new then
      local set = build.configTab:CopyConfigSet(build.configTab.activeConfigSetId, a.new)
      build.configTab:SetActiveConfigSet(set.id)
    else
      build.configTab:SetActiveConfigSet(a.id)
    end
  else
    error("Unknown set kind")
  end
  build:SyncLoadouts(true)
  build.buildFlag = true
  recalc()
  return { ok = true }
end

function S.gemList()
  if gemCache then return gemCache end
  local out = arr()
  for id, gem in pairs(build.data.gems) do
    local ge = gem.grantedEffect
    if ge and not ge.hideFromSideBar or (ge and ge.support) then
      -- Weapons the skill needs (PoB's names: "Spear", "One Hand Mace", "Staff" for quarterstaves…)
      local weapons
      for w in pairs(ge.weaponTypes or {}) do
        if w ~= "None" then
          weapons = weapons or arr()
          weapons[#weapons + 1] = w
        end
      end
      if weapons then table.sort(weapons) end
      out[#out + 1] = {
        id = id, name = gem.name, support = ge.support or false, icon = gemIcon(ge), gemType = gem.gemType,
        tier = (gem.Tier and gem.Tier > 0) and gem.Tier or nil, lineage = (gem.tags and gem.tags.lineage) and true or nil,
        color = ge.color, tags = gem.tagString or nil, maxLevel = gem.naturalMaxLevel, weapons = weapons,
      }
    end
  end
  table.sort(out, function(x, y) return x.name < y.name end)
  gemCache = out
  return out
end

-- Gem tooltip: a build gem (group, gem) or a gem from the list (gemId, level).
local gemTooltipMod
function S.gemTooltip(a)
  gemTooltipMod = gemTooltipMod or LoadModule("Classes/GemTooltip")
  local inst
  if a.group then
    local g = group(a.group)
    local gem = g.gemList[a.gem]
    if not gem then error("Unknown gem") end
    inst = gem
  else
    local gd = build.data.gems[a.gemId]
    if not gd then error("Unknown gem: " .. tostring(a.gemId)) end
    inst = { gemData = gd, level = a.level or 1, quality = a.quality or 0, enabled = true, count = 1 }
  end
  if not inst.gemData then error("Gem not recognised") end
  local tt = new("Tooltip"):Tooltip()
  gemTooltipMod.AddGemTooltip(tt, build, inst, {})
  local lines = tooltipLines(tt)
  for _, l in ipairs(lines) do
    if l.segs and l.segs[1] then l.segs[1].t = l.segs[1].t:gsub("^%s+", "") end
  end
  local ge = inst.gemData.grantedEffect
  return { lines = lines, support = ge.support or false, color = ge.color }
end

---------------------------------------------------------------------------
-- Demo build (tests, and to explore the app without a build of your own)
---------------------------------------------------------------------------

-- First base (alphabetically) of the requested type, preferring a subtype.
local function pickBase(itemType, subType)
  local names = {}
  eachBase(function(name, base)
    -- Regular bases only: not hidden (unique bases), not Runeforged or Runemastered (Verisium)
    if base.type == itemType and (not subType or base.subType == subType) and not base.hidden and not name:match("Unset")
      and not name:match("Quarterstaff") and not name:match("^Runeforged ") and not name:match("^Runemastered ") then
      names[#names + 1] = name
    end
  end)
  table.sort(names)
  return names[math.min(#names, 8)]
end

local DEMO_ITEMS = {
  { "Staff", nil, { "+3 to Level of all Spell Skills", "90% increased Spell Damage", "28% increased Cast Speed", "+40% to Critical Damage Bonus" } },
  { "Body Armour", "Energy Shield", { "+120 to maximum Energy Shield", "+90 to maximum Life", "+38% to Fire Resistance", "+35% to Cold Resistance" } },
  { "Helmet", "Energy Shield", { "+55 to maximum Energy Shield", "+70 to maximum Life", "+40% to Lightning Resistance" } },
  { "Gloves", "Energy Shield", { "+40 to maximum Energy Shield", "+60 to maximum Life", "+30% to Cold Resistance", "+21% to Chaos Resistance" } },
  { "Boots", "Energy Shield", { "30% increased Movement Speed", "+65 to maximum Life", "+36% to Fire Resistance" } },
  { "Amulet", nil, { "+80 to maximum Life", "25% increased Mana Regeneration Rate", "+40 to Intelligence", "35% increased Critical Hit Chance for Spells" } },
  { "Ring", nil, { "+60 to maximum Life", "+40% to Lightning Resistance", "+30% to Cold Resistance" } },
  { "Ring", nil, { "+55 to maximum Life", "+38% to Fire Resistance", "Adds 10 to 40 Lightning damage to Attacks" } },
  { "Belt", nil, { "+90 to maximum Life", "+40% to Cold Resistance", "+25% to Lightning Resistance" } },
}

-- Blank build: level 1, PoB's default class (pick yours in the tree), nothing equipped
-- Renames the open build (its name in the app and in the saved file's name suggestion).
function S.setBuildName(a)
  local name = type(a and a.name) == "string" and a.name:gsub("^%s+", ""):gsub("%s+$", "") or ""
  if name == "" then error("The build needs a name.") end
  build.buildName = name
  build.modFlag = true
  return { ok = true }
end

function S.blankBuild(a)
  a = a or {}
  newBuild()
  local name = type(a.name) == "string" and a.name:gsub("^%s+", ""):gsub("%s+$", "") or ""
  build.buildName = name ~= "" and name or "New build"
  local spec = build.spec
  local class = a.classId and spec.tree.classes[a.classId]
  if class then
    spec:SelectClass(a.classId)
    if a.ascId and a.ascId ~= 0 and class.classes[a.ascId] then spec:SelectAscendClass(a.ascId) end
    spec:BuildAllDependsAndPaths()
  end
  runCallback("OnFrame")
  return { ok = true }
end

-- A build from the game's build planner (.build files, often one per stage in a zip): a new build with one loadout
-- per stage (tree, gems, items and config sets of the same name). Passives are read by their string id, the
-- ascendancy by its internal id (Witch3), gems by their game id; items are the planner's target items (base +
-- wanted lines). Gem levels follow the stage's level (the highest level its items and gems ask for).
local GAME_SLOT = {
  Weapon1 = "Weapon 1", Offhand1 = "Weapon 2", Weapon2 = "Weapon 1 Swap", Offhand2 = "Weapon 2 Swap",
  Helm1 = "Helmet", BodyArmour1 = "Body Armour", Gloves1 = "Gloves", Boots1 = "Boots", Amulet1 = "Amulet",
  Belt1 = "Belt", Ring1 = "Ring 1", Ring2 = "Ring 2", Ring3 = "Ring 3",
}
-- The game's passive ids ("witch_sorceress_notable1") <-> nodes of the build's tree. PoB's 1.0 tree gives the
-- node names instead of those ids; its older trees still have them, with the same node hashes, so the newest
-- older tree that has them fills in (loaded once, PoB keeps it). Nodes new in 1.0 are not in it: they are left out.
local gameIdsCache
local function gameIds()
  local tree = build.spec.tree
  if gameIdsCache and gameIdsCache.tree == tree then return gameIdsCache end
  local byString, ofNode = {}, {}
  local function add(t)
    local n = 0
    for id, node in pairs(t.nodes) do
      local sid = node.iname
      if sid and sid ~= node.dn and tree.nodes[id] and not ofNode[id] then
        if not byString[sid] then byString[sid] = id end
        ofNode[id] = sid
        n = n + 1
      end
    end
    return n
  end
  add(tree)
  for i = #treeVersionList, 1, -1 do
    local v = treeVersionList[i]
    if v ~= build.spec.treeVersion then
      local ok, t = pcall(main.LoadTree, main, v)
      if ok and t and t.nodes and add(t) > 0 then break end
    end
  end
  gameIdsCache = { tree = tree, byString = byString, ofNode = ofNode }
  return gameIdsCache
end

-- The game's build files do not say which attribute each attribute passive gives: once the stage's gear and gems
-- are in, each goes where the requirements lack the most (then to what they ask the most, the class breaking ties),
-- as when allocating by hand.
local function spreadAttributes(spec)
  local ids = {}
  for id, n in pairs(spec.allocNodes) do
    if n.isAttribute then ids[#ids + 1] = id end
  end
  if #ids == 0 then return end
  table.sort(ids)
  local amount = {}
  for _, id in ipairs(ids) do
    local opt = spec.tree.nodes[id].options and spec.tree.nodes[id].options[1]
    amount[id] = opt and opt.stats and opt.stats[1] and tonumber(opt.stats[1]:match("(%d+)")) or 5
    spec:SwitchAttributeNode(id, 1)
  end
  spec:BuildAllDependsAndPaths()
  build.buildFlag = true
  pcall(runCallback, "OnFrame")
  local out = build.calcsTab.mainOutput or {}
  local class = spec.tree.classes and spec.tree.classes[spec.curClassId] or {}
  local need = {}
  for i, k in ipairs({ "Str", "Dex", "Int" }) do
    local have = out[k] or 0
    -- every attribute passive is on Strength now: take them off
    if i == 1 then for _, id in ipairs(ids) do have = have - amount[id] end end
    local lean = (class["base_" .. k:lower()] or 0) / 1000
    need[i] = { short = (out["Req" .. k] or 0) - have, req = (out["Req" .. k] or 0) + lean }
  end
  for _, id in ipairs(ids) do
    local best = 1
    for i = 2, 3 do
      if need[i].short > need[best].short then best = i end
    end
    if need[best].short <= 0 then
      best = 1
      for i = 2, 3 do
        if need[i].req > need[best].req then best = i end
      end
    end
    need[best].short = need[best].short - amount[id]
    spec:SwitchAttributeNode(id, best)
  end
  spec:BuildAllDependsAndPaths()
  build.buildFlag = true
end

function S.importGameBuild(a)
  local stages = a.stages or {}
  if #stages == 0 then error("No stage in this file") end
  newBuild()
  build.buildName = (type(a.name) == "string" and a.name ~= "") and a.name or "Game build"
  local tree = build.spec.tree
  local byString = gameIds().byString
  local gemByGameId = {}
  for key, g in pairs(build.data.gems) do
    gemByGameId[key] = g
    if g.gameId then gemByGameId[g.gameId] = g end
  end
  local uniqueList = (__mainObject__ and __mainObject__.main and __mainObject__.main.uniqueDB or {}).list or {}
  local itemIds = {}
  local report = { stages = arr(), missingNodes = 0, missingGems = arr(), missingItems = arr() }
  local seenGem, seenItem = {}, {}
  local maxLevel = 1

  local function itemRaw(text)
    local lines = {}
    for l in tostring(text or ""):gmatch("[^\r\n]+") do
      l = l:gsub("^%s*%d+%.%s*", ""):gsub("^%s+", ""):gsub("%s+$", "")
      if l ~= "" then lines[#lines + 1] = l end
    end
    local head = table.remove(lines, 1)
    if not head then return nil end
    if not baseOf(head) then
      -- A unique by its name
      for key, src in pairs(uniqueList) do
        if key:sub(1, #head + 2) == head .. ", " then return src.raw end
      end
      return nil
    end
    local rarity = #lines == 0 and "NORMAL" or #lines <= 2 and "MAGIC" or "RARE"
    local out = { "Rarity: " .. rarity }
    if rarity == "RARE" then out[#out + 1] = "Planned " .. head end
    out[#out + 1] = head
    for _, l in ipairs(lines) do out[#out + 1] = l end
    return table.concat(out, "\n"), head
  end

  for i, st in ipairs(stages) do
    local name = tostring(st.name or ("Stage " .. i))
    local d = st.data or {}
    if i == 1 then
      -- The new build's own sets become the first stage
      build.treeTab.specList[1].title = name
      build.itemsTab.itemSets[build.itemsTab.itemSetOrderList[1]].title = name
      build.skillsTab.skillSets[build.skillsTab.skillSetOrderList[1]].title = name
      build.configTab.configSets[build.configTab.configSetOrderList[1]].title = name
      build:SyncLoadouts()
    else
      build:NewLoadout(name)
    end
    -- Stage level: the highest level its items and gems start at
    local level = 1
    for _, list in ipairs({ d.inventory_slots or {}, d.skills or {} }) do
      for _, e in ipairs(list) do
        local lv = type(e.level_interval) == "table" and tonumber(e.level_interval[1]) or nil
        if lv and lv > level then level = lv end
      end
    end
    if tostring(name):lower():match("endgame") then level = math.max(level, 90) end
    if level > maxLevel then maxLevel = level end
    -- Passive tree
    local spec = build.spec
    local hashes, seen, missing, sets = {}, {}, 0, {}
    for _, n in ipairs(d.passives or {}) do
      local id = n.id and byString[n.id]
      if id and not seen[id] then
        seen[id] = true
        hashes[#hashes + 1] = id
        -- A passive of one weapon set only (1 or 2)
        local ws = tonumber(n.weapon_set)
        if ws == 1 or ws == 2 then sets[id] = ws end
      elseif not id then missing = missing + 1 end
    end
    report.missingNodes = report.missingNodes + missing
    local asc = type(d.ascendancy) == "string" and d.ascendancy ~= "" and d.ascendancy or nil
    if asc and not (tree.internalAscendNameMap[asc] or tree.ascendNameMap[asc] or tree.classNameMap[asc]) then asc = nil end
    if asc then
      spec:ImportFromNodeList(asc, nil, nil, 0, hashes, sets, {}, {})
    else
      spec:ImportFromNodeList(nil, spec.curClassId, spec.curAscendClassId or 0, 0, hashes, sets, {}, {})
    end
    -- Passives PoB dropped because they do not link up to the class start (ids that moved between trees: PoB's
    -- 1.0 tree has no game ids, see gameIds): each is taken with PoB's shortest path, nearest first.
    local rerouted = 0
    for _ = 1, #hashes do
      local best, bestLen
      for _, id in ipairs(hashes) do
        local node = spec.nodes[id]
        if node and not node.alloc and node.type ~= "Mastery" and node.path and #node.path > 0 and (not bestLen or #node.path < bestLen) then
          best, bestLen = node, #node.path
        end
      end
      if not best then break end
      spec.allocMode = sets[best.id] or 0
      local ok = pcall(spec.AllocNode, spec, best)
      spec.allocMode = 0
      if not ok then break end
      rerouted = rerouted + 1
    end
    report.reroutedNodes = (report.reroutedNodes or 0) + rerouted
    -- Gems: active gems at the stage's level (about a level every 5), supports at 1
    local gemLevel = math.max(1, math.min(20, math.floor(level / 5) + 1))
    for _, sk in ipairs(d.skills or {}) do
      local g = sk.id and gemByGameId[sk.id]
      if g then
        local text = { g.name .. " " .. gemLevel .. "/0  1" }
        for _, sup in ipairs(sk.support_skills or {}) do
          local sg = sup.id and gemByGameId[sup.id]
          if sg then text[#text + 1] = sg.name .. " 1/0  1"
          elseif sup.id and not seenGem[sup.id] then seenGem[sup.id] = true; report.missingGems[#report.missingGems + 1] = sup.id end
        end
        pcall(function() build.skillsTab:PasteSocketGroup(table.concat(text, "\n")) end)
      elseif sk.id and not seenGem[sk.id] then
        seenGem[sk.id] = true
        report.missingGems[#report.missingGems + 1] = sk.id
      end
    end
    -- Items, the same text reuses the same item in every stage
    local it = build.itemsTab
    local placed = 0
    for _, e in ipairs(d.inventory_slots or {}) do
      local slotName = GAME_SLOT[e.inventory_id or ""]
      local x = tonumber(e.slot_x) or 0
      if e.inventory_id == "Flask1" then slotName = "Flask " .. (x + 1) end
      if e.inventory_id == "Charm1" then slotName = "Charm " .. (x + 1) end
      -- A unique may come by its name only
      local rawItem = itemRaw(e.additional_text or e.unique_name)
      local slot = slotName and it.slots[slotName]
      if rawItem and slot then
        local id = itemIds[rawItem]
        if not id then
          local item = new("Item"):Item(rawItem)
          if item.base then
            item = fillUnique(item)
            item:NormaliseQuality()
            it:AddItem(item, true)
            id = item.id
            itemIds[rawItem] = id
          end
        end
        if id and it:IsItemValidForSlot(it.items[id], slotName) then
          slot:SetSelItemId(id)
          placed = placed + 1
        end
      else
        local what = tostring(e.additional_text or e.unique_name or ""):match("^[^\r\n]*") or ""
        if what ~= "" and not seenItem[what] then seenItem[what] = true; report.missingItems[#report.missingItems + 1] = what end
      end
    end
    it:PopulateSlots()
    spreadAttributes(spec)
    -- The stage's main skill (the guide's gem that deals the most damage there) goes first in its skill set: the
    -- main skill is one group number for the whole build, so it stays right when switching loadouts
    do
      local list = build.skillsTab.socketGroupList or {}
      local bestI, bestDps = nil, 0
      for gi, g in ipairs(list) do
        if not g.source then
          build.mainSocketGroup = gi
          build.buildFlag = true
          local ok = pcall(runCallback, "OnFrame")
          local o = ok and build.calcsTab.mainOutput or {}
          local dps = (num(o.CombinedDPS) or 0) + (type(o.Minion) == "table" and (num(o.Minion.CombinedDPS) or 0) or 0)
          if dps > bestDps then bestI, bestDps = gi, dps end
        end
      end
      if bestI and bestI > 1 then table.insert(list, 1, table.remove(list, bestI)) end
      build.mainSocketGroup = 1
    end
    report.stages[#report.stages + 1] = { name = name, level = level, passives = #hashes, gems = #(build.skillsTab.socketGroupList or {}), items = placed }
  end
  -- Character level of the last stage; the guide's author and link in the notes
  build.characterLevelAutoMode = false
  build.characterLevel = math.min(100, maxLevel)
  pcall(function() build.controls.characterLevel:SetText(tostring(build.characterLevel)) end)
  local first = stages[1].data or {}
  local notes = { "Imported from the game's build planner." }
  if first.author then notes[#notes + 1] = "Author: " .. tostring(first.author) end
  if first.link then notes[#notes + 1] = "Guide: " .. tostring(first.link) end
  notes[#notes + 1] = "One loadout per stage: " .. table.concat((function()
    local n = {}
    for _, st in ipairs(report.stages) do n[#n + 1] = st.name .. " (level " .. st.level .. ")" end
    return n
  end)(), ", ") .. "."
  local edit = build.notesTab and build.notesTab.controls.edit
  if edit then edit:SetText(table.concat(notes, "\n")) end
  -- Each stage has its main skill first (see above)
  build.mainSocketGroup = 1
  build:SyncLoadouts()
  build.buildFlag = true
  runCallback("OnFrame")
  return report
end

-- The other way: one build planner file per loadout (the active one if the build has none), as tables the app
-- writes as JSON. Items: base and explicit lines (uniques by name), with the level they ask for; gems by game id.
function S.exportGameBuild()
  local it = build.itemsTab
  local invSlot = {}
  for k, v in pairs(GAME_SLOT) do invSlot[v] = k end
  -- The author and guide link kept in the notes by the import
  local edit = build.notesTab and build.notesTab.controls.edit
  local notes = edit and edit.buf or ""
  local author = notes:match("Author: ([^\r\n]+)")
  local link = notes:match("Guide: ([^\r\n]+)")
  build:SyncLoadouts(true)
  local names = {}
  for _, v in ipairs(build.controls.buildLoadouts.list or {}) do
    if type(v) == "string" and not v:match("^%^7%^7") and v ~= "No Loadouts" and build:GetLoadoutByName(v) then names[#names + 1] = v end
  end
  local before = build.controls.buildLoadouts.selIndex and build.controls.buildLoadouts.list[build.controls.buildLoadouts.selIndex]
  local function one(stageName)
    local spec = build.spec
    local cls = spec.tree.classes[spec.curClassId]
    local asc = cls and cls.classes and cls.classes[spec.curAscendClassId]
    local passives = arr()
    local ofNode = gameIds().ofNode
    for id, node in pairs(spec.allocNodes) do
      -- The game lists the ascendancy start, not the class start
      if ofNode[id] and node.type ~= "ClassStart" then
        local e = { id = ofNode[id] }
        if node.allocMode and node.allocMode ~= 0 then e.weapon_set = node.allocMode end
        passives[#passives + 1] = e
      end
    end
    table.sort(passives, function(x, y) return x.id < y.id end)
    local skills = arr()
    for _, g in ipairs(build.skillsTab.socketGroupList or {}) do
      if not g.source then
        local active, supports = nil, arr()
        for _, gem in ipairs(g.gemList or {}) do
          local gd = gem.gemData
          if gd and gd.gameId then
            if gd.grantedEffect and gd.grantedEffect.support then supports[#supports + 1] = { id = gd.gameId }
            elseif not active then active = gd.gameId end
          end
        end
        if active then
          local e = { id = active }
          if #supports > 0 then e.support_skills = supports end
          skills[#skills + 1] = e
        end
      end
    end
    local inv = arr()
    for _, slot in ipairs(it.orderedSlots) do
      local item = slot.selItemId and slot.selItemId ~= 0 and it.items[slot.selItemId]
      local id, x = invSlot[slot.slotName], 0
      local f = slot.slotName:match("^Flask (%d)$")
      local c = slot.slotName:match("^Charm (%d)$")
      if f then id, x = "Flask1", tonumber(f) - 1 end
      if c then id, x = "Charm1", tonumber(c) - 1 end
      if item and id and not slot.nodeId then
        local e = { inventory_id = id, slot_x = x, slot_y = 0 }
        local req = item.requirements and tonumber(item.requirements.level) or 1
        e.level_interval = arr()
        e.level_interval[1] = math.max(1, req)
        e.level_interval[2] = 100
        if item.rarity == "UNIQUE" or item.rarity == "RELIC" then
          e.unique_name = item.title or item.name
        else
          local lines = { item.baseName }
          local n = 0
          for _, l in ipairs(item.explicitModLines or {}) do
            local text = l.line and l.line:gsub("{[^}]*}", "") or ""
            if text ~= "" then n = n + 1; lines[#lines + 1] = n .. ". " .. text end
          end
          e.additional_text = table.concat(lines, "\n")
        end
        inv[#inv + 1] = e
      end
    end
    local out = { name = stageName, ascendancy = asc and asc.internalId or nil, passives = passives, skills = skills, inventory_slots = inv }
    if author then out.author = author end
    if link then out.link = link end
    return out
  end
  local files = arr()
  if #names <= 1 then
    files[1] = one(build.buildName or "Build")
  else
    for _, n in ipairs(names) do
      build:SetActiveLoadout(build:GetLoadoutByName(n))
      files[#files + 1] = one(n .. " - " .. (build.buildName or "Build"))
    end
    if before and build:GetLoadoutByName(before) then build:SetActiveLoadout(build:GetLoadoutByName(before)) end
    build.buildFlag = true
    runCallback("OnFrame")
  end
  return { name = build.buildName or "Build", files = files }
end

-- Classes and their ascendancies on the current tree (New build dialog).
function S.classList()
  local tree = build.spec.tree
  local out = arr()
  for cid, c in pairs(tree.classes) do
    local ascs = arr()
    for aid, asc in pairs(c.classes or {}) do
      if aid ~= 0 then ascs[#ascs + 1] = { id = aid, name = asc.name } end
    end
    table.sort(ascs, function(x, y) return x.id < y.id end)
    out[#out + 1] = { id = cid, name = c.name, ascendancies = ascs }
  end
  table.sort(out, function(x, y) return x.id < y.id end)
  return out
end

function S.demoBuild()
  newBuild()
  local spec = build.spec
  -- Class and ascendancy
  for id, class in pairs(spec.tree.classes) do
    if class.name == "Sorceress" then
      spec:SelectClass(id)
      for aid, asc in pairs(class.classes) do
        if aid ~= 0 and asc.name == "Stormweaver" then spec:SelectAscendClass(aid) end
      end
    end
  end
  build.characterLevel = 70
  build.characterLevelAutoMode = false

  -- Passives: take nearby notables first, then fill in.
  local function used()
    local n = 0
    for _, node in pairs(spec.allocNodes) do
      if not node.ascendancyName and node.type ~= "ClassStart" then n = n + 1 end
    end
    return n
  end
  local target = 60
  local guard = 0
  while used() < target and guard < 200 do
    guard = guard + 1
    local best, bestScore
    for id, node in pairs(spec.nodes) do
      if not node.alloc and node.path and not node.ascendancyName and node.modKey ~= ""
        and (node.type == "Notable" or node.type == "Normal") and (node.pathDist or 99) <= 4 then
        local score = (node.type == "Notable" and 0 or 10) + node.pathDist * 2 + (id % 7) / 10
        if not bestScore or score < bestScore then best, bestScore = node, score end
      end
    end
    if not best then break end
    spec:AllocNode(best)
  end
  -- Ascendancy: a few nodes
  for _ = 1, 3 do
    for _, node in pairs(spec.nodes) do
      local _, ascUsed = spec:CountAllocNodes()
      if not node.alloc and node.path and node.ascendancyName == spec.curAscendClassName
        and node.type ~= "AscendClassStart" and (node.pathDist or 99) <= 2
        and ascUsed + node.pathDist <= 8 then
        spec:AllocNode(node)
      end
    end
  end

  -- Items
  for i, def in ipairs(DEMO_ITEMS) do
    local base = pickBase(def[1], def[2])
    if base then
      local raw = "Rarity: Rare\nDemo " .. i .. "\n" .. base .. "\n--------\n" .. table.concat(def[3], "\n")
      build.itemsTab.displayItem = nil
      build.itemsTab:CreateDisplayItemFromRaw(raw)
      if build.itemsTab.displayItem then build.itemsTab:AddDisplayItem() end
    end
  end

  -- Skills
  build.skillsTab:PasteSocketGroup("Fireball 20/0  1\nRapid Casting I 1/0  1\nControlled Destruction 1/0  1\nPierce I 1/0  1")
  build.skillsTab:PasteSocketGroup("Arc 20/0  1\nChain I 1/0  1")
  build.mainSocketGroup = 1
  build.buildName = "Demo: Stormweaver Sorceress"
  recalc()
  return { ok = true }
end

---------------------------------------------------------------------------
-- Stat advice: which stats help the skill that deals the most damage. The list of stats to try comes from the
-- app (theorycraft notes per kind of skill); each one is measured here: its best tier in PoB's mod tables, added
-- to the equipped item that can roll it (or as a jewel), and the DPS computed by the engine.
---------------------------------------------------------------------------

-- The skill dealing the most damage: first in Full DPS when skills are counted there, else the main skill.
-- Runs `fn` with skill group `group` as the main skill (the engine computes the main skill's damage), then puts the
-- main skill back. Used to measure stats for another skill of the build.
local function withMainGroup(group, fn)
  group = tonumber(group)
  if not group or group == build.mainSocketGroup or not build.skillsTab.socketGroupList[group] then return fn() end
  local prev = build.mainSocketGroup
  build.mainSocketGroup = group
  recalc()
  local ok, r = pcall(fn)
  build.mainSocketGroup = prev
  recalc()
  if not ok then error(r, 0) end
  return r
end

-- The skill Best stats works for: the one dealing the most damage, or the one picked (`a.name`), with the build's
-- damaging skills to pick from.
function S.topSkill(a)
  -- A group: its damaging skills (a meta gem's triggered spells included) with their tags and DPS
  local g = a and a.group and build.skillsTab.socketGroupList[a.group]
  if g and a.whole then
    local calcFunc = build.calcsTab:GetMiscCalculator()
    local perSkill = {}
    local total = groupTotal(calcFunc, a.group, nil, perSkill) or 0
    local tags, seen, trigger, meta = arr(), {}, false, nil
    local parts = arr()
    for _, gem in ipairs(g.gemList or {}) do
      local gd = gem.gemData
      local ge = gd and gd.grantedEffect
      if gd and ge and not ge.support and gem.enabled ~= false then
        local own = arr()
        for t, on in pairs(gd.tags or {}) do
          if on then
            own[#own + 1] = t
            if not seen[t] then seen[t] = true; tags[#tags + 1] = t end
          end
        end
        if gd.tags and (gd.tags.meta or gd.tags.trigger) then trigger = true; meta = meta or gd.name end
        local dps
        for _, ps in ipairs(perSkill) do
          if ps.name == ge.name then dps = (dps or 0) + ps.dps end
        end
        parts[#parts + 1] = { name = gd.name, tags = own, dps = dps, meta = (gd.tags and gd.tags.meta) and true or nil }
      end
    end
    local weapon = build.itemsTab.items[(build.itemsTab.slots["Weapon 1"] or {}).selItemId or 0]
    local first
    for _, p in ipairs(parts) do
      if not p.meta then first = first or p.name end
    end
    return {
      name = g.label and g.label ~= "" and g.label or first or (parts[1] and parts[1].name), tags = tags, parts = parts,
      trigger = trigger, meta = meta, dps = total, weapon = weapon and weapon.base and weapon.base.type or nil,
    }
  end
  if a and a.group and not a.inner then
    return withMainGroup(a.group, function()
      local main = build.calcsTab.mainEnv.player.mainSkill
      local name = main and main.activeEffect and main.activeEffect.grantedEffect and main.activeEffect.grantedEffect.name
      local r = S.topSkill({ inner = true, name = name })
      local o = build.calcsTab.mainOutput or {}
      r.name = name or r.name
      r.dps = num(o.CombinedDPS) + (type(o.Minion) == "table" and num(o.Minion.CombinedDPS) or 0)
      return r
    end)
  end
  local out = build.calcsTab.mainOutput or {}
  local name, dps
  local skills = arr()
  for _, s in ipairs(type(out.SkillDPS) == "table" and out.SkillDPS or {}) do
    if num(s.dps) > 0 then skills[#skills + 1] = { name = s.name, dps = num(s.dps) } end
    if not dps or num(s.dps) > dps then name, dps = s.name, num(s.dps) end
  end
  table.sort(skills, function(x, y) return x.dps > y.dps end)
  local main = build.calcsTab.mainEnv.player.mainSkill
  local mainName = main and main.activeEffect and main.activeEffect.grantedEffect and main.activeEffect.grantedEffect.name
  name = name or mainName
  if a and a.name then
    name = a.name
    for _, s in ipairs(skills) do
      if s.name == a.name then dps = s.dps end
    end
  end
  -- Tags of that skill's gem
  local tags = arr()
  for _, g in ipairs(build.skillsTab.socketGroupList) do
    for _, gem in ipairs(g.gemList or {}) do
      local ge = gem.gemData and gem.gemData.grantedEffect
      if #tags == 0 and ge and name and (ge.name == name or name:find(ge.name, 1, true) == 1) then
        for t, on in pairs(gem.gemData.tags or {}) do
          if on then tags[#tags + 1] = t end
        end
      end
    end
  end
  local weapon = build.itemsTab.items[(build.itemsTab.slots["Weapon 1"] or {}).selItemId or 0]
  return {
    name = name, mainName = mainName, tags = tags, skills = skills,
    weapon = weapon and weapon.base and weapon.base.type or nil,
    dps = dps or (num(out.CombinedDPS) + (type(out.Minion) == "table" and num(out.Minion.CombinedDPS) or 0)),
  }
end

-- "Adds (5-8) to (12-15) Physical Damage" and "Adds # to # Physical Damage" have the same shape
local function modShape(s)
  s = s:gsub("%(%-?[%d%.]+%-%-?[%d%.]+%)", "#")
  s = s:gsub("%-?%d+%.?%d*", "#")
  s = s:gsub("%+#", "#"):gsub("%s+", " ")
  return s:lower()
end

-- Slot names of the notes -> base tags in PoB's data
local SLOT_TAG = {
  Wand = "wand", Staff = "staff", Focus = "focus", Amulet = "amulet", Ring = "ring", Helmet = "helmet", Gloves = "gloves",
  Boots = "boots", Belt = "belt", ["Body Armour"] = "body_armour", Bow = "bow", Crossbow = "crossbow", Quiver = "quiver",
  Sceptre = "sceptre", Mace = "mace", Spear = "spear", Quarterstaff = "warstaff", Shield = "shield", Talisman = "talisman",
}
-- Weapons whose damage lines are local (they change the weapon itself, not the character)
local MARTIAL = { bow = true, crossbow = true, mace = true, spear = true, warstaff = true, talisman = true }

local function weightFor(mod, tag)
  for i, k in ipairs(mod.weightKey or {}) do
    if k == tag then return mod.weightVal and mod.weightVal[i] or 0 end
  end
  return nil
end

-- Best tier (highest level) of a mod whose lines have the given shapes, preferring those that roll on `tag`.
local function bestTier(shapes, tag, jewel)
  local tables = jewel and { data.itemMods.Jewel } or { data.itemMods.Item, data.itemMods.Desecrated }
  local best, bestScore
  for _, tbl in ipairs(tables) do
    for _, mod in pairs(tbl or {}) do
      if type(mod) == "table" and #mod >= #shapes then
        local ok = true
        for i, sh in ipairs(shapes) do
          if type(mod[i]) ~= "string" or modShape(mod[i]) ~= sh then ok = false break end
        end
        if ok then
          local w = tag and weightFor(mod, tag)
          local score = ((jewel or (w and w > 0)) and 100000 or 0) + (mod.level or 0)
          if not bestScore or score > bestScore then best, bestScore = mod, score end
        end
      end
    end
  end
  return best
end

-- A range "(60-69)" becomes the middle roll
local function midRoll(line)
  return (line:gsub("%((%-?[%d%.]+)%-(%-?[%d%.]+)%)", function(a, b)
    local m = (tonumber(a) + tonumber(b)) / 2
    if not (a:find("%.") or b:find("%.")) then m = math.floor(m) end
    return tostring(m)
  end))
end

-- Equipped slot whose item has the base tag
local function equippedWith(tag)
  for _, slot in ipairs(build.itemsTab.orderedSlots) do
    local item = slot.selItemId and build.itemsTab.items[slot.selItemId]
    if item and item.base and item.base.tags and item.base.tags[tag] and not slot.nodeId then
      local okS, shown = pcall(function() return slot:IsShown() end)
      if okS and shown then return slot.slotName, item end
    end
  end
end

local function adviceDps(o, full, skill)
  -- A skill of the Full DPS list picked by name: its own DPS
  if skill and type(o.SkillDPS) == "table" then
    for _, s in ipairs(o.SkillDPS) do
      if s.name == skill then return num(s.dps) end
    end
  end
  if full and o.FullDPS then return num(o.FullDPS) end
  return num(o.CombinedDPS) + (type(o.Minion) == "table" and num(o.Minion.CombinedDPS) or 0)
end

-- Value a stat is measured on: "dps" (the picked group's total DPS, else Full DPS / main skill), "ehp", or any key
-- of the engine's output (Life, MovementSpeedMod, Spirit…).
local function metricValue(o, metric)
  if metric == "ehp" then return num(o.TotalEHP) or 0 end
  return num(o[metric]) or 0
end
local function measurer(a, calcFunc)
  local full = false
  for _, g in ipairs(build.skillsTab.socketGroupList) do
    if g.includeInFullDPS and g.enabled ~= false then full = true end
  end
  local cache = {}
  return function(override, metric)
    metric = metric or "dps"
    if metric == "dps" then
      if a.group and build.skillsTab.socketGroupList[a.group] then return groupTotal(calcFunc, a.group, override) or 0 end
      return adviceDps(calcFunc(override or {}, full), full, a.skill)
    end
    if not override and cache[metric] then return cache[metric] end
    local v = metricValue(calcFunc(override or {}, false), metric)
    if not override then cache[metric] = v end
    return v
  end, full
end

local function cleanSlot(w)
  return (w:gsub("%s*%(.*%)", ""))
end

function S.statAdvice(a)
  -- Each stat is measured on its metric (default: the DPS of the picked group, all its skills added up)
  local calcFunc = build.calcsTab:GetMiscCalculator()
  local measure, full = measurer(a, calcFunc)
  local before = measure(nil, "dps")
  local results = arr()
  for _, st in ipairs(a.stats or {}) do
    local metric = st.metric or "dps"
    local r = { mod = st.mod, metric = metric }
    if st.line then
      -- A literal line (a passive's wording, e.g. "Meta Skills gain 15% increased Energy"), as a passive would give it
      local lines = {}
      for part in (st.line .. " / "):gmatch("(.-) / ") do lines[#lines + 1] = part end
      r.line = st.line
      local modList = new("ModList"):ModList()
      for _, l in ipairs(lines) do
        local ml, extra = modLib.parseMod(l)
        if not ml or extra then r.unsupported = true end
        if ml then modList:AddList(ml) end
      end
      local node = { id = -424242, type = "Normal", dn = "Stat advice", modList = modList, sd = lines }
      local after = measure({ addNodes = { [node] = true } }, metric)
      local b0 = metric == "dps" and before or measure(nil, metric)
      r.slot, r.before, r.after = "Anywhere", b0, after
      r.gain = after - b0
      r.pct = b0 > 0 and (after - b0) / b0 * 100 or 0
    else
    local parts = {}
    for p in (st.mod .. " / "):gmatch("(.-) / ") do parts[#parts + 1] = modShape(p) end
    -- Where to try it: the first slot of the notes that the build has equipped, else a jewel, else any slot
    local where = st.where or {}
    local slotName, item, tag, jewel
    local onlyMartial = #where > 0
    for _, w in ipairs(where) do
      local name = cleanSlot(w)
      local t = SLOT_TAG[name]
      if not (t and MARTIAL[t]) then onlyMartial = false end
      if t and not slotName then
        local sn, it = equippedWith(t)
        if sn then slotName, item, tag = sn, it, t end
      end
      if name == "Jewel" then jewel = true end
    end
    if not slotName then
      for _, w in ipairs(where) do
        local t = SLOT_TAG[cleanSlot(w)]
        if t then tag = t break end
      end
    end
    local asJewel = jewel and not slotName
    local mod = bestTier(parts, tag, asJewel)
    if not mod then
      mod = bestTier(parts, nil, not asJewel)
      if mod and not asJewel then asJewel = true end
    end
    if not mod then
      r.note = "not found in Path of Building's mod tables"
    elseif not slotName and onlyMartial then
      local names = {}
      for _, w in ipairs(where) do names[#names + 1] = cleanSlot(w):lower() end
      r.note = "needs a " .. table.concat(names, " or ")
    else
      local lines = {}
      for i = 1, #parts do lines[i] = midRoll(mod[i]) end
      r.line = table.concat(lines, " / ")
      -- A line the engine cannot read would show as "no gain": say so instead
      for _, l in ipairs(lines) do
        local ml, extra = modLib.parseMod(l)
        if not ml or extra then r.unsupported = true end
      end
      local after
      if slotName then
        -- The equipped item with the line added: local lines (weapon damage, armour) count as on the real item
        local copy = new("Item"):Item(item:BuildRaw() .. "\n" .. table.concat(lines, "\n"))
        if copy.base then
          copy:BuildAndParseRaw()
          after = measure({ repSlotName = slotName, repItem = copy }, metric)
          r.slot = slotName
        end
      end
      if not after then
        -- As a passive skill would give it (jewels, or no item to put it on)
        local modList = new("ModList"):ModList()
        for _, l in ipairs(lines) do
          local ml = modLib.parseMod(l)
          if ml then modList:AddList(ml) end
        end
        local node = { id = -424242, type = "Normal", dn = "Stat advice", modList = modList, sd = lines }
        after = measure({ addNodes = { [node] = true } }, metric)
        r.slot = asJewel and "Jewel" or "Anywhere"
      end
      local b = metric == "dps" and before or measure(nil, metric)
      r.before, r.after = b, after
      r.gain = after - b
      r.pct = b > 0 and (after - b) / b * 100 or 0
    end
    end
    results[#results + 1] = r
  end
  return { before = before, full = full, results = results }
end

-- Best upgrade per slot: for each equipped item, which of the stats can roll on its base and how much DPS it would
-- add there (best tier, middle roll, added to the item as it is). Plus one new jewel.
local function linesOf(mod, n)
  local lines = {}
  for i = 1, n do lines[i] = midRoll(mod[i]) end
  return lines
end

local function readable(lines)
  for _, l in ipairs(lines) do
    local ml, extra = modLib.parseMod(l)
    if not ml or extra then return false end
  end
  return true
end

function S.bestUpgrades(a)
  local calcFunc = build.calcsTab:GetMiscCalculator()
  local measure, full = measurer(a, calcFunc)
  local before = measure(nil, "dps")
  local stats = {}
  for _, st in ipairs(a.stats or {}) do
    local parts = {}
    for p in (st.mod .. " / "):gmatch("(.-) / ") do parts[#parts + 1] = modShape(p) end
    local tags, jewel = {}, false
    for _, w in ipairs(st.where or {}) do
      local name = cleanSlot(w)
      if SLOT_TAG[name] then tags[#tags + 1] = SLOT_TAG[name] end
      if name == "Jewel" then jewel = true end
    end
    stats[#stats + 1] = { mod = st.mod, parts = parts, tags = tags, jewel = jewel }
  end
  local function option(st, mod, out)
    local lines = linesOf(mod, #st.parts)
    local after = measure(out(lines), "dps")
    return { mod = st.mod, line = table.concat(lines, " / "), gain = after - before, pct = before > 0 and (after - before) / before * 100 or 0 }
  end
  local slots = arr()
  for _, slot in ipairs(build.itemsTab.orderedSlots) do
    local item = slot.selItemId and build.itemsTab.items[slot.selItemId]
    local okS, shown = pcall(function() return slot:IsShown() end)
    if item and item.base and item.base.tags and not slot.nodeId and okS and shown and item.base.type ~= "Jewel" and item.base.type ~= "Flask" and item.base.type ~= "Charm" then
      local entry = { slot = slot.slotName, item = item.title or item.name or item.baseName, base = item.baseName, unique = item.rarity == "UNIQUE" or item.rarity == "RELIC", corrupted = item.corrupted and true or false, options = arr() }
      if not entry.unique and not entry.corrupted then
        for _, st in ipairs(stats) do
          for _, t in ipairs(st.tags) do
            if item.base.tags[t] then
              local mod = bestTier(st.parts, t, false)
              local w = mod and weightFor(mod, t)
              if mod and w and w > 0 then
                local lines = linesOf(mod, #st.parts)
                if readable(lines) then
                  entry.options[#entry.options + 1] = option(st, mod, function(ls)
                    local copy = new("Item"):Item(item:BuildRaw() .. "\n" .. table.concat(ls, "\n"))
                    copy:BuildAndParseRaw()
                    return { repSlotName = slot.slotName, repItem = copy }
                  end)
                end
              end
              break
            end
          end
        end
        table.sort(entry.options, function(x, y) return x.gain > y.gain end)
      end
      slots[#slots + 1] = entry
    end
  end
  -- A new jewel with one of the jewel stats
  local jewel = { slot = "Jewel", item = "A new jewel", options = arr() }
  for _, st in ipairs(stats) do
    if st.jewel then
      local mod = bestTier(st.parts, nil, true)
      if mod and readable(linesOf(mod, #st.parts)) then
        jewel.options[#jewel.options + 1] = option(st, mod, function(ls)
          local modList = new("ModList"):ModList()
          for _, l in ipairs(ls) do
            local ml = modLib.parseMod(l)
            if ml then modList:AddList(ml) end
          end
          return { addNodes = { [{ id = -424242, type = "Normal", dn = "Stat advice", modList = modList, sd = ls }] = true } }
        end)
      end
    end
  end
  table.sort(jewel.options, function(x, y) return x.gain > y.gain end)
  if #jewel.options > 0 then slots[#slots + 1] = jewel end
  table.sort(slots, function(x, y)
    local gx, gy = x.options[1] and x.options[1].gain or -1, y.options[1] and y.options[1].gain or -1
    return gx > gy
  end)
  return { before = before, full = full, slots = slots }
end

-- Items tab, a slot picked, "To buy": what a replacement for the worn item must bring (the limits the build breaks
-- with the slot empty) and every affix that can roll on its base, best tier, middle roll, added to the worn item:
-- the engine's DPS and eHP change for each. A list to search the in-game trade with.
function S.slotShopping(a)
  local it = build.itemsTab
  local slot = it.slots[a.slot]
  local item = slot and slot.selItemId and it.items[slot.selItemId]
  if not item or not item.base then error("No item in this slot") end
  local calcFunc = build.calcsTab:GetMiscCalculator()
  local full = false
  for _, g in ipairs(build.skillsTab.socketGroupList) do
    if g.includeInFullDPS and g.enabled ~= false then full = true end
  end
  local function sample(override)
    local o = calcFunc(override or {}, full)
    return adviceDps(o, full) or 0, num(o.TotalEHP) or 0, o
  end
  local dps0, ehp0, before = sample()
  local _, _, empty = sample({ repSlotName = a.slot })
  local mods = arr()
  local ok, fresh = pcall(newCraftItem, item.baseName, "RARE", "To buy")
  if ok and fresh and fresh.affixes then
    local fams = {}
    for _, mod in pairs(fresh.affixes) do
      if (mod.type == "Prefix" or mod.type == "Suffix") and (mod.level or 0) <= 82 and fresh:GetModSpawnWeight(mod) > 0 then
        local fam = mod.type .. ":" .. (mod.group or table.concat(mod.statOrder or {}, ","))
        if not fams[fam] or (mod.level or 0) > (fams[fam].level or 0) then fams[fam] = mod end
      end
    end
    local worn = item:BuildRaw()
    for _, mod in pairs(fams) do
      local lines = linesOf(mod, #mod)
      if #lines > 0 and readable(lines) then
        local copy = new("Item"):Item(worn .. "\n" .. table.concat(lines, "\n"))
        copy:BuildAndParseRaw()
        local d, e = sample({ repSlotName = a.slot, repItem = copy })
        local ranged = {}
        for i = 1, #mod do ranged[i] = mod[i] end
        mods[#mods + 1] = {
          mod = table.concat(ranged, " / "), kind = mod.type, level = mod.level or 0,
          dps = dps0 > 0 and (d - dps0) / dps0 * 100 or 0, ehp = ehp0 > 0 and (e - ehp0) / ehp0 * 100 or 0,
        }
      end
    end
  end
  return {
    slot = a.slot, item = item.title or item.name, base = item.baseName, rarity = item.rarity,
    keep = warningsOf(empty, before), mods = mods, hasDps = dps0 > 0,
  }
end

-- Items tab, a slot picked: the mods of the item it holds (to find similar items), then the engine's numbers with
-- database items (uniques, bases) in place of it: DPS, life, energy shield and eHP before and after.
function S.slotCompare(a)
  local it = build.itemsTab
  if not it.slots[a.slot] then error("Unknown slot: " .. tostring(a.slot)) end
  local full = false
  for _, g in ipairs(build.skillsTab.socketGroupList) do
    if g.includeInFullDPS and g.enabled ~= false then full = true end
  end
  local calcFunc = build.calcsTab:GetMiscCalculator()
  local function sample(o)
    return { dps = adviceDps(o, full), life = num(o.Life) or 0, es = num(o.EnergyShield) or 0, ehp = num(o.TotalEHP) or 0 }
  end
  local res = { full = full, items = arr() }
  if a.current then
    local cur = it.slots[a.slot].selItemId and it.items[it.slots[a.slot].selItemId]
    res.before = sample(calcFunc({}, full))
    res.mods = cur and modTexts(cur) or arr()
  end
  for _, k in ipairs(a.items or {}) do
    local ok, r = pcall(function()
      local item
      if k.kind == "build" then
        -- One of the build's own items (a jewel kept aside…), as it is
        item = it.items[tonumber(k.key)]
        if not item then error("Unknown item: " .. tostring(k.key)) end
      else
        local src = dbItem(k)
        item = new("Item"):Item(src.raw or src:BuildRaw())
        item:NormaliseQuality()
        item:BuildAndParseRaw()
      end
      if not it:IsItemValidForSlot(item, a.slot) then return { kind = k.kind, key = k.key, invalid = true } end
      return { kind = k.kind, key = k.key, after = sample(calcFunc({ repSlotName = a.slot, repItem = item }, full)) }
    end)
    res.items[#res.items + 1] = ok and r or { kind = k.kind, key = k.key, error = tostring(r) }
  end
  return res
end

---------------------------------------------------------------------------
-- Config: custom modifiers typed by hand (PoB's "Custom Modifiers" groups)
---------------------------------------------------------------------------

-- Each line, and whether PoB understands it (the same test PoB uses to colour the line and to apply it).
local function modLineStatus(text)
  local lines = arr()
  for line in ((text or "") .. "\n"):gmatch("([^\n]*)\n") do
    local stripped = StripEscapes(line):match("^%s*(.-)%s*$")
    if stripped ~= "" then
      local ok, mods, extra = pcall(modLib.parseMod, stripped)
      lines[#lines + 1] = { text = stripped, ok = (ok and mods and not extra) and true or false }
    end
  end
  return lines
end

local function customModsList()
  local ct = build.configTab
  local set = ct.configSets[ct.activeConfigSetId]
  if not set.customModsList or #set.customModsList == 0 then
    set.customModsList = { { title = "Default", enabled = true, text = (set.input and set.input.customMods) or "" } }
  end
  return set.customModsList
end

-- The groups of the active config set, each line checked, and what each group gives (the engine's numbers with and
-- without it).
function S.customMods()
  local ct = build.configTab
  local list = customModsList()
  local full = false
  for _, g in ipairs(build.skillsTab.socketGroupList) do
    if g.includeInFullDPS and g.enabled ~= false then full = true end
  end
  local function sample(o)
    return { dps = adviceDps(o, full), life = num(o.Life) or 0, es = num(o.EnergyShield) or 0, ehp = num(o.TotalEHP) or 0 }
  end
  local calcFunc = build.calcsTab:GetMiscCalculator()
  local now = sample(calcFunc({}, full))
  local groups = arr()
  for i, block in ipairs(list) do
    local g = { title = block.title or ("Group " .. i), enabled = block.enabled ~= false, text = block.text or "", lines = modLineStatus(block.text) }
    -- What the group changes: the build without it (enabled) or with it (disabled)
    local any = false
    for _, l in ipairs(g.lines) do if l.ok then any = true end end
    if any then
      local ok, other = pcall(function()
        local cur = block.enabled ~= false
        block.enabled = not cur
        ct:BuildModList()
        local o = sample(build.calcsTab:GetMiscCalculator()({}, full))
        block.enabled = cur
        ct:BuildModList()
        return o
      end)
      if ok then g.without = g.enabled and other or now; g.with = g.enabled and now or other end
    end
    groups[#groups + 1] = g
  end
  return { groups = groups, full = full }
end

-- Replaces the groups of the active config set ({ title, enabled, text } each) and recalculates.
function S.setCustomMods(a)
  if type(a.groups) ~= "table" then error("Missing groups") end
  local ct = build.configTab
  local set = ct.configSets[ct.activeConfigSetId]
  local list = {}
  for i, g in ipairs(a.groups) do
    list[#list + 1] = { title = (type(g.title) == "string" and g.title ~= "") and g.title or ("Group " .. i), enabled = g.enabled ~= false, text = type(g.text) == "string" and g.text or "" }
  end
  if #list == 0 then list[1] = { title = "Default", enabled = true, text = "" } end
  set.customModsList = list
  if set.input then set.input.customMods = nil end
  undo(ct)
  ct:BuildModList()
  recalc()
  pcall(ct.UpdateCustomModsControls, ct)
  return { ok = true }
end

-- Lines typed so far, checked without changing the build (live feedback while typing).
function S.checkModLines(a)
  return { lines = modLineStatus(a and a.text) }
end

return S
