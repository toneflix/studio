-- A small stand-in for REAPER's API: a project of tracks, items, takes and envelopes in
-- memory, enough to run the sync script outside REAPER.

local project = { tracks = {}, tempo = 120, changes = 0, playing = false, cursor = 0, guid = 0 }
local mock = { project = project }

local function touch() project.changes = project.changes + 1 end

local function newTrack()
  return { ext = {}, info = { P_NAME = '', I_CUSTOMCOLOR = 0, B_MUTE = 0, I_SOLO = 0, D_VOL = 1, D_PAN = 0 }, items = {}, envs = {} }
end

local function findItem(item)
  for _, track in ipairs(project.tracks) do
    for i, it in ipairs(track.items) do if it == item then return track, i end end
  end
end

reaper = {
  GetResourcePath = function() return '/reaper' end,
  genGuid = function() project.guid = project.guid + 1 return string.format('{0000-%04d}', project.guid) end,
  time_precise = function() return mock.now or 0 end,
  GetProjectStateChangeCount = function() return project.changes end,
  CountTracks = function() return #project.tracks end,
  GetTrack = function(_, i) return project.tracks[i + 1] end,
  InsertTrackAtIndex = function(i) table.insert(project.tracks, i + 1, newTrack()) touch() end,
  DeleteTrack = function(track)
    for i, t in ipairs(project.tracks) do if t == track then table.remove(project.tracks, i) end end
    touch()
  end,
  GetSetMediaTrackInfo_String = function(track, key, value, set)
    local store = key:sub(1, 6) == 'P_EXT:' and track.ext or track.info
    local name = key:sub(1, 6) == 'P_EXT:' and key:sub(7) or key
    if set then store[name] = value touch() end
    return true, store[name] or ''
  end,
  GetMediaTrackInfo_Value = function(track, key) return track.info[key] or 0 end,
  SetMediaTrackInfo_Value = function(track, key, value) track.info[key] = value touch() return true end,
  ColorFromNative = function(c) return c & 0xff, (c >> 8) & 0xff, (c >> 16) & 0xff end,
  ColorToNative = function(r, g, b) return r | (g << 8) | (b << 16) end,
  GetTrackEnvelopeByName = function(track, name) return track.envs[name] end,
  SetOnlyTrackSelected = function(track) project.selected = track end,
  Main_OnCommand = function(command)
    local name = command == 40406 and 'Volume' or command == 40407 and 'Pan'
    if name and project.selected then project.selected.envs[name] = { points = {} } touch() end
  end,
  GetEnvelopeScalingMode = function() return 0 end,
  ScaleFromEnvelopeMode = function(_, v) return v end,
  ScaleToEnvelopeMode = function(_, v) return v end,
  CountEnvelopePoints = function(env) return #env.points end,
  GetEnvelopePoint = function(env, i) local p = env.points[i + 1] return true, p.time, p.value, 0, 0, false end,
  DeleteEnvelopePointRange = function(env) env.points = {} touch() end,
  InsertEnvelopePoint = function(env, time, value) env.points[#env.points + 1] = { time = time, value = value } touch() end,
  Envelope_SortPoints = function(env) table.sort(env.points, function(a, b) return a.time < b.time end) end,
  CountTrackMediaItems = function(track) return #track.items end,
  GetTrackMediaItem = function(track, i) return track.items[i + 1] end,
  AddMediaItemToTrack = function(track)
    local item = { ext = {}, info = { D_POSITION = 0, D_LENGTH = 0, D_VOL = 1, D_FADEINLEN = 0, D_FADEOUTLEN = 0 }, takes = {} }
    track.items[#track.items + 1] = item
    touch()
    return item
  end,
  DeleteTrackMediaItem = function(track, item)
    for i, it in ipairs(track.items) do if it == item then table.remove(track.items, i) end end
    touch()
  end,
  GetMediaItem_Track = function(item) return (findItem(item)) end,
  MoveMediaItemToTrack = function(item, track)
    local from, i = findItem(item)
    table.remove(from.items, i)
    track.items[#track.items + 1] = item
    touch()
  end,
  GetSetMediaItemInfo_String = function(item, key, value, set)
    local name = key:sub(7)
    if set then item.ext[name] = value touch() end
    return true, item.ext[name] or ''
  end,
  GetMediaItemInfo_Value = function(item, key) return item.info[key] or 0 end,
  SetMediaItemInfo_Value = function(item, key, value) item.info[key] = value touch() return true end,
  AddTakeToMediaItem = function(item)
    local take = { info = { D_STARTOFFS = 0, D_VOL = 1 }, name = '' }
    item.takes[#item.takes + 1] = take
    touch()
    return take
  end,
  GetActiveTake = function(item) return item.takes[1] end,
  TakeIsMIDI = function(take) return take.midi == true end,
  GetMediaItemTake_Source = function(take) return take.source end,
  SetMediaItemTake_Source = function(take, source) take.source = source touch() end,
  PCM_Source_CreateFromFile = function(file) return { file = file } end,
  GetMediaSourceFileName = function(source) return source.file end,
  GetSetMediaItemTakeInfo_String = function(take, key, value, set)
    if set then take.name = value touch() end
    return true, take.name
  end,
  GetMediaItemTakeInfo_Value = function(take, key) return take.info[key] or 0 end,
  SetMediaItemTakeInfo_Value = function(take, key, value) take.info[key] = value touch() return true end,
  Master_GetTempo = function() return project.tempo end,
  SetCurrentBPM = function(_, bpm) project.tempo = bpm touch() end,
  TimeMap_GetTimeSigAtTime = function() return 4, 4, project.tempo end,
  PreventUIRefresh = function() end,
  Undo_BeginBlock = function() end,
  Undo_EndBlock = function() end,
  UpdateArrange = function() end,
  GetPlayState = function() return project.playing and 1 or 0 end,
  GetPlayPosition = function() return project.cursor end,
  GetCursorPosition = function() return project.cursor end,
  SetEditCurPos = function(time) project.cursor = time end,
  OnPlayButton = function() project.playing = true end,
  OnStopButton = function() project.playing = false end,
}

-- A track made in REAPER, with an audio item on it.
function mock.addTrack(name, file)
  reaper.InsertTrackAtIndex(#project.tracks, true)
  local track = project.tracks[#project.tracks]
  track.info.P_NAME = name
  if file then
    local item = reaper.AddMediaItemToTrack(track)
    local take = reaper.AddTakeToMediaItem(item)
    take.source = { file = file }
    item.info.D_POSITION = 1
    item.info.D_LENGTH = 4
  end
  return track
end

return mock
