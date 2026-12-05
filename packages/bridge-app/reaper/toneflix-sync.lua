-- Toneflix Studio live sync for REAPER.
--
-- Keeps this project and a Toneflix Studio session in step through the Toneflix Studio
-- bridge: tracks (name, colour, mute, solo, volume, pan, volume and pan automation),
-- audio items (position, length, offset, gain, fades, file) and play, stop and position
-- go both ways. Run it from Actions > Show action list > Load ReaScript, with the bridge
-- running (toneflix-bridge). Run it again to stop.
--
-- The bridge and this script pass messages through files in <REAPER resource path>/toneflix-sync.

local VERSION = '1'
local DIR = reaper.GetResourcePath() .. '/toneflix-sync'
local EXT = 'P_EXT:toneflix_id'
local EPSILON = 1e-6

---------------------------------------------------------------------------
-- JSON
---------------------------------------------------------------------------

local json = {}
local ARRAY = { __name = 'array' }

-- A table that is written as a JSON array even when empty.
function json.array(t)
  return setmetatable(t or {}, ARRAY)
end

local escapes = { ['"'] = '\\"', ['\\'] = '\\\\', ['\b'] = '\\b', ['\f'] = '\\f', ['\n'] = '\\n', ['\r'] = '\\r', ['\t'] = '\\t' }

local function encodeString(s)
  return '"' .. s:gsub('[%c"\\]', function(c)
    return escapes[c] or string.format('\\u%04x', c:byte())
  end) .. '"'
end

function json.encode(value)
  local kind = type(value)

  if kind == 'nil' then return 'null' end
  if kind == 'boolean' then return value and 'true' or 'false' end
  if kind == 'number' then
    if value ~= value or value == math.huge or value == -math.huge then return '0' end
    if math.type and math.type(value) == 'integer' then return tostring(value) end
    return string.format('%.10g', value)
  end
  if kind == 'string' then return encodeString(value) end

  local parts = {}

  if getmetatable(value) == ARRAY or #value > 0 then
    for i = 1, #value do parts[i] = json.encode(value[i]) end
    return '[' .. table.concat(parts, ',') .. ']'
  end

  local keys = {}
  for k in pairs(value) do keys[#keys + 1] = k end
  table.sort(keys)
  for _, k in ipairs(keys) do parts[#parts + 1] = encodeString(tostring(k)) .. ':' .. json.encode(value[k]) end

  return '{' .. table.concat(parts, ',') .. '}'
end

function json.decode(text)
  local pos = 1

  local function space()
    pos = text:find('[^ \t\r\n]', pos) or #text + 1
  end

  local value

  local function str()
    local out = {}
    pos = pos + 1

    while true do
      local c = text:sub(pos, pos)

      if c == '"' then
        pos = pos + 1
        return table.concat(out)
      elseif c == '\\' then
        local e = text:sub(pos + 1, pos + 1)
        local map = { b = '\b', f = '\f', n = '\n', r = '\r', t = '\t' }

        if e == 'u' then
          local code = tonumber(text:sub(pos + 2, pos + 5), 16)
          out[#out + 1] = utf8 and utf8.char(code) or string.char(code % 256)
          pos = pos + 6
        else
          out[#out + 1] = map[e] or e
          pos = pos + 2
        end
      elseif c == '' then
        error('unterminated string')
      else
        local stop = text:find('["\\]', pos) or #text + 1
        out[#out + 1] = text:sub(pos, stop - 1)
        pos = stop
      end
    end
  end

  function value()
    space()

    local c = text:sub(pos, pos)

    if c == '{' then
      local t = {}
      pos = pos + 1
      space()
      if text:sub(pos, pos) == '}' then pos = pos + 1 return t end

      while true do
        space()
        local k = str()
        space()
        pos = pos + 1 -- :
        t[k] = value()
        space()
        local sep = text:sub(pos, pos)
        pos = pos + 1
        if sep == '}' then return t end
      end
    elseif c == '[' then
      local t = json.array()
      pos = pos + 1
      space()
      if text:sub(pos, pos) == ']' then pos = pos + 1 return t end

      while true do
        t[#t + 1] = value()
        space()
        local sep = text:sub(pos, pos)
        pos = pos + 1
        if sep == ']' then return t end
      end
    elseif c == '"' then
      return str()
    elseif text:sub(pos, pos + 3) == 'true' then
      pos = pos + 4
      return true
    elseif text:sub(pos, pos + 4) == 'false' then
      pos = pos + 5
      return false
    elseif text:sub(pos, pos + 3) == 'null' then
      pos = pos + 4
      return nil
    else
      local number = text:match('^-?%d+%.?%d*[eE]?[-+]?%d*', pos)
      if not number or number == '' then error('bad JSON at ' .. pos) end
      pos = pos + #number
      return tonumber(number)
    end
  end

  return value()
end

---------------------------------------------------------------------------
-- Reading and writing the project
---------------------------------------------------------------------------

local function round(x)
  return math.floor(x * 1e6 + 0.5) / 1e6
end

local function same(a, b)
  if type(a) == 'number' and type(b) == 'number' then return math.abs(a - b) < EPSILON end
  return a == b
end

local function newId()
  return 'r' .. reaper.genGuid(''):gsub('[{}%-]', ''):lower()
end

-- The id kept on a track or item, given one when it has none.
local function trackId(track)
  local _, id = reaper.GetSetMediaTrackInfo_String(track, EXT, '', false)
  if id == '' then
    id = newId()
    reaper.GetSetMediaTrackInfo_String(track, EXT, id, true)
  end
  return id
end

local function itemId(item)
  local _, id = reaper.GetSetMediaItemInfo_String(item, EXT, '', false)
  if id == '' then
    id = newId()
    reaper.GetSetMediaItemInfo_String(item, EXT, id, true)
  end
  return id
end

local function colorOf(track)
  local native = reaper.GetMediaTrackInfo_Value(track, 'I_CUSTOMCOLOR')
  if native & 0x1000000 == 0 then return nil end
  local r, g, b = reaper.ColorFromNative(native & 0xffffff)
  return string.format('#%02x%02x%02x', r, g, b)
end

local function nativeColor(hex)
  if not hex then return 0 end
  local r, g, b = hex:match('^#(%x%x)(%x%x)(%x%x)$')
  if not r then return 0 end
  return reaper.ColorToNative(tonumber(r, 16), tonumber(g, 16), tonumber(b, 16)) | 0x1000000
end

-- REAPER's pan envelope runs from 1 (left) to -1 (right), the other way round from ours.
local ENVELOPES = {
  volume = { name = 'Volume', command = 40406, sign = 1 },
  pan = { name = 'Pan', command = 40407, sign = -1 },
}

local function readEnvelope(track, param)
  local spec = ENVELOPES[param]
  local env = reaper.GetTrackEnvelopeByName(track, spec.name)
  if not env then return nil end

  local mode = reaper.GetEnvelopeScalingMode(env)
  local points = json.array()

  for i = 0, reaper.CountEnvelopePoints(env) - 1 do
    local _, time, value = reaper.GetEnvelopePoint(env, i)
    points[#points + 1] = { time = round(time), value = round(spec.sign * reaper.ScaleFromEnvelopeMode(mode, value)) }
  end

  return #points > 0 and points or nil
end

local function writeEnvelope(track, param, points)
  local spec = ENVELOPES[param]
  local env = reaper.GetTrackEnvelopeByName(track, spec.name)

  if not env then
    if not points or #points == 0 then return end
    reaper.SetOnlyTrackSelected(track)
    reaper.Main_OnCommand(spec.command, 0)
    env = reaper.GetTrackEnvelopeByName(track, spec.name)
    if not env then return end
  end

  local mode = reaper.GetEnvelopeScalingMode(env)

  reaper.DeleteEnvelopePointRange(env, -1, math.huge)
  for _, point in ipairs(points or {}) do
    reaper.InsertEnvelopePoint(env, point.time, reaper.ScaleToEnvelopeMode(mode, spec.sign * point.value), 0, 0, false, true)
  end
  reaper.Envelope_SortPoints(env)
end

local function sameEnvelope(a, b)
  a, b = a or {}, b or {}
  if #a ~= #b then return false end
  for i = 1, #a do
    if not same(a[i].time, b[i].time) or not same(a[i].value, b[i].value) then return false end
  end
  return true
end

-- Every track and audio item in the project, as the studio sees them.
local function snapshot()
  local tracks, items = json.array(), json.array()

  for t = 0, reaper.CountTracks(0) - 1 do
    local track = reaper.GetTrack(0, t)
    local id = trackId(track)
    local _, name = reaper.GetSetMediaTrackInfo_String(track, 'P_NAME', '', false)

    tracks[#tracks + 1] = {
      id = id,
      name = name ~= '' and name or ('Track ' .. (t + 1)),
      color = colorOf(track),
      mute = reaper.GetMediaTrackInfo_Value(track, 'B_MUTE') > 0,
      solo = reaper.GetMediaTrackInfo_Value(track, 'I_SOLO') > 0,
      volume = round(reaper.GetMediaTrackInfo_Value(track, 'D_VOL')),
      pan = round(reaper.GetMediaTrackInfo_Value(track, 'D_PAN')),
      automation = { volume = readEnvelope(track, 'volume'), pan = readEnvelope(track, 'pan') },
    }

    for i = 0, reaper.CountTrackMediaItems(track) - 1 do
      local item = reaper.GetTrackMediaItem(track, i)
      local take = reaper.GetActiveTake(item)

      if take and not reaper.TakeIsMIDI(take) then
        local source = reaper.GetMediaItemTake_Source(take)
        local _, takeName = reaper.GetSetMediaItemTakeInfo_String(take, 'P_NAME', '', false)

        items[#items + 1] = {
          id = itemId(item),
          track = id,
          file = source and reaper.GetMediaSourceFileName(source, '') or nil,
          start = round(reaper.GetMediaItemInfo_Value(item, 'D_POSITION')),
          length = round(reaper.GetMediaItemInfo_Value(item, 'D_LENGTH')),
          offset = round(reaper.GetMediaItemTakeInfo_Value(take, 'D_STARTOFFS')),
          gain = round(reaper.GetMediaItemInfo_Value(item, 'D_VOL') * reaper.GetMediaItemTakeInfo_Value(take, 'D_VOL')),
          fadeIn = round(reaper.GetMediaItemInfo_Value(item, 'D_FADEINLEN')),
          fadeOut = round(reaper.GetMediaItemInfo_Value(item, 'D_FADEOUTLEN')),
          name = takeName ~= '' and takeName or nil,
        }
      end
    end
  end

  local num, denom = reaper.TimeMap_GetTimeSigAtTime(0, 0)

  return { bpm = round(reaper.Master_GetTempo()), meter = json.array({ num, denom }), tracks = tracks, items = items }
end

-- Tracks and audio items by id.
local function index()
  local tracks, items = {}, {}

  for t = 0, reaper.CountTracks(0) - 1 do
    local track = reaper.GetTrack(0, t)
    local _, id = reaper.GetSetMediaTrackInfo_String(track, EXT, '', false)
    if id ~= '' then tracks[id] = track end

    for i = 0, reaper.CountTrackMediaItems(track) - 1 do
      local item = reaper.GetTrackMediaItem(track, i)
      local _, iid = reaper.GetSetMediaItemInfo_String(item, EXT, '', false)
      if iid ~= '' then items[iid] = item end
    end
  end

  return tracks, items
end

local function byId(list)
  local map = {}
  for _, entry in ipairs(list or {}) do map[entry.id] = entry end
  return map
end

local function setTrack(track, value, field)
  if not same(reaper.GetMediaTrackInfo_Value(track, field), value) then reaper.SetMediaTrackInfo_Value(track, field, value) end
end

local function setItem(item, value, field)
  if not same(reaper.GetMediaItemInfo_Value(item, field), value) then reaper.SetMediaItemInfo_Value(item, field, value) end
end

local function setTake(take, value, field)
  if not same(reaper.GetMediaItemTakeInfo_Value(take, field), value) then reaper.SetMediaItemTakeInfo_Value(take, field, value) end
end

-- Whether the studio changed a field since its last project, or the entry is new.
local function changed(before, after, key)
  return not before or json.encode(before[key]) ~= json.encode(after[key])
end

local function applyTrack(track, t, before)
  local _, name = reaper.GetSetMediaTrackInfo_String(track, 'P_NAME', '', false)
  if changed(before, t, 'name') and name ~= t.name then reaper.GetSetMediaTrackInfo_String(track, 'P_NAME', t.name or '', true) end

  if changed(before, t, 'color') then setTrack(track, nativeColor(t.color), 'I_CUSTOMCOLOR') end
  if changed(before, t, 'mute') then setTrack(track, t.mute and 1 or 0, 'B_MUTE') end
  if changed(before, t, 'solo') then setTrack(track, t.solo and 2 or 0, 'I_SOLO') end
  if changed(before, t, 'volume') then setTrack(track, t.volume or 1, 'D_VOL') end
  if changed(before, t, 'pan') then setTrack(track, t.pan or 0, 'D_PAN') end

  for param in pairs(ENVELOPES) do
    local points = t.automation and t.automation[param]
    local was = before and before.automation and before.automation[param]

    if not before or not sameEnvelope(points, was) then
      if not sameEnvelope(points, readEnvelope(track, param)) then writeEnvelope(track, param, points) end
    end
  end
end

local function applyItem(item, i, track, before)
  if changed(before, i, 'track') and reaper.GetMediaItem_Track(item) ~= track then reaper.MoveMediaItemToTrack(item, track) end

  local take = reaper.GetActiveTake(item) or reaper.AddTakeToMediaItem(item)
  local source = reaper.GetMediaItemTake_Source(take)
  local file = source and reaper.GetMediaSourceFileName(source, '') or ''

  if changed(before, i, 'file') and i.file and i.file ~= file then
    local fresh = reaper.PCM_Source_CreateFromFile(i.file)
    if fresh then reaper.SetMediaItemTake_Source(take, fresh) end
  end

  local _, takeName = reaper.GetSetMediaItemTakeInfo_String(take, 'P_NAME', '', false)
  if changed(before, i, 'name') and i.name and takeName ~= i.name then reaper.GetSetMediaItemTakeInfo_String(take, 'P_NAME', i.name, true) end

  if changed(before, i, 'start') then setItem(item, i.start, 'D_POSITION') end
  if changed(before, i, 'length') then setItem(item, i.length, 'D_LENGTH') end
  if changed(before, i, 'offset') then setTake(take, i.offset or 0, 'D_STARTOFFS') end
  if changed(before, i, 'gain') then
    setTake(take, 1, 'D_VOL')
    setItem(item, i.gain or 1, 'D_VOL')
  end
  if changed(before, i, 'fadeIn') then setItem(item, i.fadeIn or 0, 'D_FADEINLEN') end
  if changed(before, i, 'fadeOut') then setItem(item, i.fadeOut or 0, 'D_FADEOUTLEN') end
end

---------------------------------------------------------------------------
-- Sync
---------------------------------------------------------------------------

local sync = { last = nil, sent = nil, changes = -1, transport = nil, outbox = {} }

-- Queue a message for the bridge.
local function post(message)
  sync.outbox[#sync.outbox + 1] = message
end

--[[
  Apply the studio's project. Only what changed since its last project is applied, and
  only what the studio once had is removed, so edits made here meanwhile survive.
]]
function sync.applyState(state)
  local before = sync.last or { tracks = {}, items = {} }
  local oldTracks, oldItems = byId(before.tracks), byId(before.items)
  local tracks, items = index()

  reaper.PreventUIRefresh(1)
  reaper.Undo_BeginBlock()

  if state.bpm and not same(state.bpm, before.bpm) and not same(state.bpm, reaper.Master_GetTempo()) then reaper.SetCurrentBPM(0, state.bpm, false) end

  for _, t in ipairs(state.tracks or {}) do
    local track = tracks[t.id]
    local was = oldTracks[t.id]

    if not track then
      reaper.InsertTrackAtIndex(reaper.CountTracks(0), true)
      track = reaper.GetTrack(0, reaper.CountTracks(0) - 1)
      reaper.GetSetMediaTrackInfo_String(track, EXT, t.id, true)
      tracks[t.id] = track
      was = nil
    end

    if not was or json.encode(was) ~= json.encode(t) then applyTrack(track, t, was) end
  end

  for _, i in ipairs(state.items or {}) do
    local track = tracks[i.track]
    local item = items[i.id]
    local was = oldItems[i.id]

    if track then
      if not item then
        item = reaper.AddMediaItemToTrack(track)
        reaper.GetSetMediaItemInfo_String(item, EXT, i.id, true)
        reaper.AddTakeToMediaItem(item)
        items[i.id] = item
        was = nil
      end

      if not was or json.encode(was) ~= json.encode(i) then applyItem(item, i, track, was) end
    end
  end

  local keepItems, keepTracks = byId(state.items), byId(state.tracks)

  for id in pairs(oldItems) do
    if not keepItems[id] and items[id] then reaper.DeleteTrackMediaItem(reaper.GetMediaItem_Track(items[id]), items[id]) end
  end
  for id in pairs(oldTracks) do
    if not keepTracks[id] and tracks[id] then reaper.DeleteTrack(tracks[id]) end
  end

  reaper.Undo_EndBlock('Toneflix Studio sync', -1)
  reaper.PreventUIRefresh(-1)
  reaper.UpdateArrange()

  sync.last = state
end

function sync.applyTransport(message)
  local playing = reaper.GetPlayState() & 1 == 1

  if message.playing and not playing then
    reaper.SetEditCurPos(message.time or 0, false, false)
    reaper.OnPlayButton()
  elseif not message.playing and playing then
    reaper.OnStopButton()
    reaper.SetEditCurPos(message.time or 0, false, false)
  else
    reaper.SetEditCurPos(message.time or 0, false, playing)
  end

  sync.transport = { playing = message.playing, time = message.time or 0, at = reaper.time_precise() }
end

function sync.receive(message)
  if message.type == 'reaper:state' then sync.applyState(message.state)
  elseif message.type == 'reaper:transport' then sync.applyTransport(message)
  elseif message.type == 'reaper:hello' then
    -- A new studio session: start over, so nothing it never had is taken away
    sync.sent = nil
    sync.last = nil
  end
end

-- Send the project when it changed since it was last sent.
function sync.checkProject()
  local count = reaper.GetProjectStateChangeCount(0)
  if count == sync.changes then return end

  sync.changes = count

  local state = snapshot()
  local text = json.encode(state)

  sync.changes = reaper.GetProjectStateChangeCount(0)
  if text == sync.sent then return end

  sync.sent = text
  post({ type = 'reaper:state', state = state })
end

-- Send play, stop and jumps of the play position.
function sync.checkTransport()
  local now = reaper.time_precise()
  local playing = reaper.GetPlayState() & 1 == 1
  local time = playing and reaper.GetPlayPosition() or reaper.GetCursorPosition()
  local last = sync.transport

  local moved = last and (last.playing and math.abs(time - (last.time + now - last.at)) > 0.25 or not last.playing and math.abs(time - last.time) > 1e-3)

  if not last or last.playing ~= playing or moved then
    sync.transport = { playing = playing, time = time, at = now }
    if last then post({ type = 'reaper:transport', playing = playing, time = round(time) }) end
  elseif playing then
    sync.transport = { playing = playing, time = time, at = now }
  end
end

sync.json = json
sync.snapshot = snapshot

---------------------------------------------------------------------------
-- The mailbox shared with the bridge
---------------------------------------------------------------------------

local sequence = 0

local function readFile(path)
  local file = io.open(path, 'rb')
  if not file then return nil end
  local text = file:read('a')
  file:close()
  return text
end

-- Write a whole file under a temporary name, then move it into place, so the bridge never reads half of one.
local function writeFile(path, text)
  local temporary = path .. '.tmp'
  local file = io.open(temporary, 'wb')
  if not file then return false end
  file:write(text)
  file:close()
  os.remove(path)
  return os.rename(temporary, path)
end

local function readInbox()
  local names = {}
  local i = 0

  reaper.EnumerateFiles(DIR .. '/in', -1) -- re-reads the folder
  while true do
    local name = reaper.EnumerateFiles(DIR .. '/in', i)
    if not name then break end
    if name:match('%.json$') then names[#names + 1] = name end
    i = i + 1
  end
  table.sort(names)

  for _, name in ipairs(names) do
    local path = DIR .. '/in/' .. name
    local text = readFile(path)
    os.remove(path)

    if text then
      local ok, message = pcall(json.decode, text)
      if ok and type(message) == 'table' then
        local done, err = pcall(sync.receive, message)
        if not done then reaper.ShowConsoleMsg('Toneflix Studio sync: ' .. tostring(err) .. '\n') end
      end
    end
  end
end

local function flushOutbox()
  for _, message in ipairs(sync.outbox) do
    sequence = sequence + 1
    writeFile(string.format('%s/out/%013.0f-%06d.json', DIR, reaper.time_precise() * 1000, sequence), json.encode(message))
  end
  sync.outbox = {}
end

local lastAlive = 0
local running = true

local function loop()
  if not running then return end

  local now = reaper.time_precise()
  if now - lastAlive >= 1 then
    lastAlive = now
    writeFile(DIR .. '/alive.json', json.encode({ version = VERSION, project = reaper.GetProjectName(0, '') }))
  end

  readInbox()
  sync.checkProject()
  sync.checkTransport()
  flushOutbox()
  reaper.defer(loop)
end

local function start()
  for _, folder in ipairs({ '', '/in', '/out', '/media' }) do reaper.RecursiveCreateDirectory(DIR .. folder, 0) end

  local _, _, section, command = reaper.get_action_context()
  reaper.SetToggleCommandState(section, command, 1)
  reaper.RefreshToolbar2(section, command)
  reaper.atexit(function()
    running = false
    os.remove(DIR .. '/alive.json')
    reaper.SetToggleCommandState(section, command, 0)
    reaper.RefreshToolbar2(section, command)
  end)

  post({ type = 'reaper:hello', version = VERSION })
  loop()
end

-- Tests load the script with TONEFLIX_SYNC_TEST set and drive `sync` themselves
if TONEFLIX_SYNC_TEST then return sync end

start()
