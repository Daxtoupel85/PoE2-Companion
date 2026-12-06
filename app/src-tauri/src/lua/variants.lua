-- Variant analyses run inside the PoB engine (loaded by engine.rs).
-- Everything goes through PoB's "calculator" (GetMiscCalculator): it simulates a
-- change without modifying the build, as PoB's tree and gem menu do.

local M = {}

-- A number that JSON can carry (NaN and infinities become 0).
local function num(v)
  if type(v) ~= "number" or v ~= v or v == math.huge or v == -math.huge then return 0 end
  return v
end

-- When skills are ticked for Full DPS, every analysis ranks by Full DPS (all those skills together, e.g. a spell
-- and the spell Cast on Critical triggers); otherwise by the main skill and its minions, as the rest of the app
-- counts it (studio.lua: summary, gem preview).
local useFull = false

local function fullDpsInUse()
  for _, g in ipairs(build.skillsTab.socketGroupList) do
    if g.includeInFullDPS and g.enabled ~= false then return true end
  end
  return false
end

local function dpsOf(output)
  if useFull and output.FullDPS then return num(output.FullDPS) end
  local minion = type(output.Minion) == "table" and num(output.Minion.CombinedDPS) or 0
  return num(output.CombinedDPS) + minion
end

local function metrics(output)
  return {
    dps = dpsOf(output),
    life = num(output.Life),
    es = num(output.EnergyShield),
    ehp = num(output.TotalEHP),
  }
end

local function mainGroup()
  local group = build.skillsTab.socketGroupList[build.mainSocketGroup]
  if not group or not group.displaySkillList or not group.displaySkillList[1] then
    error("This build has no main skill with an active gem", 0)
  end
  return group
end

local function gemLabel(gem)
  return gem.gemData and gem.gemData.name or gem.nameSpec or "?"
end

-- The group's selected skill (Comet rather than the Cast on Critical gem that triggers it).
local function skillName(group)
  local list = group.displaySkillList or {}
  local skill = list[group.mainActiveSkill or 1] or list[1]
  local ge = skill and skill.activeEffect and skill.activeEffect.grantedEffect
  return ge and ge.name or gemLabel(group.gemList[1] or {})
end

---------------------------------------------------------------------------
-- Support gems
---------------------------------------------------------------------------

-- Computes the result with `gemData` at position `index` of the group (replacement
-- or addition), then restores the list to its original state. Taken from
-- GemSelectClass:CalcOutputWithThisGem.
local function outputWithGem(calcFunc, fast, group, index, gemData)
  local gemList = group.gemList
  local old = gemList[index]
  local saved
  if old then
    saved = { gemData = old.gemData, level = old.level, displayEffect = old.displayEffect }
  else
    gemList[index] = {
      level = gemData.naturalMaxLevel,
      quality = build.skillsTab.defaultGemQuality or 0,
      count = 1,
      enabled = true,
      enableGlobal1 = true,
      enableGlobal2 = true,
      gemId = gemData.id,
      nameSpec = gemData.name,
      skillId = gemData.grantedEffectId,
    }
  end
  local inst = gemList[index]
  inst.level = build.skillsTab:ProcessGemLevel(gemData)
  inst.gemData = gemData
  inst.displayEffect = nil
  local ok, output = pcall(calcFunc, nil, useFull, fast)
  if saved then
    inst.gemData, inst.level, inst.displayEffect = saved.gemData, saved.level, saved.displayEffect
  else
    gemList[index] = nil
  end
  if not ok then error(output, 0) end
  return output
end

local function families(gemData)
  local set = {}
  for _, f in ipairs(gemData.grantedEffect.gemFamily or {}) do set[f] = true end
  return set
end

-- Current support of the same family as `gemData` (PoE2 keeps only one: PoB
-- replaces the old one with the new one), or nil.
local function sameFamilyAs(group, gemData)
  local mine = families(gemData)
  for _, gem in ipairs(group.gemList) do
    if gem.gemData and gem.gemData.grantedEffect.support and gem.enabled ~= false then
      for f in pairs(families(gem.gemData)) do
        if mine[f] then return gemLabel(gem) end
      end
    end
  end
  return nil
end

-- Supports compatible with the main skill and not in the group.
local function candidateSupports(group)
  local present = {}
  for _, gem in ipairs(group.gemList) do
    if gem.gemData then present[gem.gemData.name] = true end
  end
  local list = {}
  for _, gemData in pairs(build.data.gems) do
    local effect = gemData.grantedEffect
    if effect.support and not effect.fromItem and not effect.fromTree and not effect.legacy
      and not present[gemData.name] then
      for _, activeSkill in ipairs(group.displaySkillList) do
        if calcLib.canGrantedEffectSupportActiveSkill(effect, activeSkill) then
          list[#list + 1] = gemData
          break
        end
      end
    end
  end
  table.sort(list, function(a, b) return a.name < b.name end)
  return list
end

-- For each compatible support: DPS when added to the group, and DPS when
-- replacing each of the current supports.
function M.gems()
  local group = mainGroup()
  useFull = fullDpsInUse()
  local calcFunc, calcBase = build.calcsTab:GetMiscCalculator()
  local fast = { nodeAlloc = true, requirementsItems = true, requirementsGems = true, skipEHP = true }
  -- Only Full DPS is read: PoB can then skip the main-skill pass of each try
  fast.fullDPSOnly = useFull
  local base = metrics(calcBase)
  local baseSkills = {}
  for _, sk in ipairs(type(calcBase.SkillDPS) == "table" and calcBase.SkillDPS or {}) do baseSkills[sk.name] = true end

  local current = {}
  local slots = {}
  for i, gem in ipairs(group.gemList) do
    if gem.gemData then
      local isSupport = gem.gemData.grantedEffect.support
      current[#current + 1] = { index = i, name = gemLabel(gem), support = isSupport and true or false,
        level = gem.level, quality = gem.quality or 0, enabled = gem.enabled ~= false }
      if isSupport and gem.enabled ~= false then
        slots[#slots + 1] = { index = i, name = gemLabel(gem) }
      end
    end
  end

  local results = {}
  local evaluations = 0
  for _, gemData in ipairs(candidateSupports(group)) do
    local entry = { name = gemData.name, lineage = gemData.grantedEffect.isLineage and true or false, add = 0, swaps = {} }
    -- Same family as a current support: an "addition" would actually replace it.
    entry.family_of = sameFamilyAs(group, gemData)
    local added = outputWithGem(calcFunc, fast, group, #group.gemList + 1, gemData)
    entry.add = dpsOf(added)
    -- In Full DPS a support can bring a hit of its own (Fiery Death's explosion on kill): name it, the gain may
    -- not apply to a single target
    if useFull and type(added.SkillDPS) == "table" then
      for _, sk in ipairs(added.SkillDPS) do
        if not baseSkills[sk.name] then entry.own_skill = sk.name break end
      end
    end
    evaluations = evaluations + 1
    for _, slot in ipairs(slots) do
      entry.swaps[#entry.swaps + 1] = {
        replaces = slot.name,
        dps = dpsOf(outputWithGem(calcFunc, fast, group, slot.index, gemData)),
      }
      evaluations = evaluations + 1
    end
    results[#results + 1] = entry
  end

  -- Value of each current support: DPS when it is removed.
  local removals = {}
  for _, slot in ipairs(slots) do
    local gem = group.gemList[slot.index]
    gem.enabled = false
    local ok, output = pcall(calcFunc, nil, useFull, fast)
    gem.enabled = true
    if not ok then error(output, 0) end
    removals[#removals + 1] = { name = slot.name, dps = dpsOf(output) }
    evaluations = evaluations + 1
  end

  return {
    skill = skillName(group),
    group = group.displayLabel or group.label or "",
    base_dps = base.dps,
    current = current,
    candidates = results,
    removals = removals,
    evaluations = evaluations,
    full_dps = useFull,
  }
end

---------------------------------------------------------------------------
-- Passives
---------------------------------------------------------------------------

local function nodeInfo(node, points, output)
  return {
    id = node.id,
    name = node.dn or "?",
    kind = node.type or "Normal",
    points = points,
    stats = node.sd or {},
    m = metrics(output),
  }
end

-- Nodes to take (full path up to `maxDepth` points) and already allocated
-- nodes that could be removed (with their dependents).
function M.passives(maxDepth)
  useFull = fullDpsInUse()
  local calcFunc, calcBase = build.calcsTab:GetMiscCalculator()
  local granted = build.calcsTab.mainEnv.grantedPassives or {}
  local adds, removes = {}, {}
  for id, node in pairs(build.spec.nodes) do
    if node.modKey and node.modKey ~= "" and not granted[id] and not node.ascendancyName
      and node.type ~= "ClassStart" and node.type ~= "AscendClassStart" and node.type ~= "Mastery" then
      if not node.alloc then
        local dist = node.pathDist or 1000
        if node.path and dist <= maxDepth then
          local set, n, via, ids = {}, 0, {}, {}
          for _, p in pairs(node.path) do
            set[p] = true; n = n + 1
            ids[#ids + 1] = p.id
            if p ~= node then via[#via + 1] = p.dn or "?" end
          end
          local info = nodeInfo(node, n, calcFunc({ addNodes = set }, useFull))
          info.via = via
          info.path = ids
          -- Value of the node alone (without its path): 0 if all the gain comes from the path.
          if n > 1 then
            info.alone = metrics(calcFunc({ addNodes = { [node] = true } }, useFull))
          end
          adds[#adds + 1] = info
        end
      elseif node.depends and #node.depends > 0 then
        local set, ids = {}, {}
        for _, p in ipairs(node.depends) do set[p] = true; ids[#ids + 1] = p.id end
        local info = nodeInfo(node, #node.depends, calcFunc({ removeNodes = set }, useFull))
        info.path = ids
        removes[#removes + 1] = info
      end
    end
  end
  return {
    base = metrics(calcBase),
    adds = adds,
    removes = removes,
    used = build.spec:CountAllocNodes(),
    full_dps = useFull,
  }
end

return M
