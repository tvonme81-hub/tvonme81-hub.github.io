'use strict';

var Provider = (function () {
  var types = {
    live: ['get_live_categories', 'get_live_streams', 'stream_id'],
    movies: ['get_vod_categories', 'get_vod_streams', 'stream_id'],
    series: ['get_series_categories', 'get_series', 'series_id']
  };

  function settings(server, user, password) {
    var url = new URL(server.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('Use an HTTPS provider URL without embedded login details. Smart TV browsers block insecure connections.');
    }
    if (!user.trim() || !password) throw new Error('Enter your username and password.');
    return { server: url.href.replace(/\/+$/, ''), user: user.trim(), password: password };
  }

  function request(profile, action, id, idField) {
    var url = profile.server + '/player_api.php?username=' + encodeURIComponent(profile.user) +
      '&password=' + encodeURIComponent(profile.password);
    if (action) url += '&action=' + action;
    if (id) url += '&' + (idField || 'series_id') + '=' + encodeURIComponent(id);
    if (action === 'get_short_epg') url += '&limit=8';
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', url);
      xhr.timeout = 20000;
      xhr.onload = function () {
        if (xhr.status < 200 || xhr.status >= 300) return reject(new Error('Provider request failed (' + xhr.status + ').'));
        try { resolve(JSON.parse(xhr.responseText)); }
        catch (error) { reject(new Error('The server returned an unsupported response.')); }
      };
      xhr.onerror = function () { reject(new Error('Cannot reach the provider from this browser. Check HTTPS and ask the provider to allow cross-origin (CORS) access.')); };
      xhr.ontimeout = function () { reject(new Error('The provider took too long to respond.')); };
      xhr.send();
    });
  }

  function signIn(profile) {
    return request(profile).then(function (result) {
      if (!result || !result.user_info || String(result.user_info.auth) !== '1') {
        throw new Error('The provider did not accept those login details.');
      }
      return profile;
    });
  }

  function artwork(profile, value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
      var url = new URL(value.trim(), profile.server + '/');
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      return url.href;
    } catch (error) { return ''; }
  }

  function clean(value) {
    if (Array.isArray(value)) value = value.filter(function (entry) { return typeof entry === 'string'; }).join(', ');
    return typeof value === 'string' ?
      value.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() : '';
  }

  function runtime(info) {
    var number = Number(info.duration_secs || info.duration_seconds);
    if (isFinite(number) && number > 0) return Math.max(1, Math.round(number / 60)) + ' min';
    var value = info.duration || info.episode_run_time || info.runtime;
    if (Array.isArray(value)) value = value[0];
    if (/^\d+$/.test(String(value)) && Number(value) > 0) return Number(value) + ' min';
    var match = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(String(value || ''));
    if (match) {
      var minutes = (Number(match[1]) || 0) * 60 + Number(match[2]) + Number(match[3]) / 60;
      return minutes > 0 ? Math.max(1, Math.round(minutes)) + ' min' : '';
    }
    return /^\d+\s*(?:min(?:utes?)?|h(?:ours?)(?:\s*\d+\s*m(?:in)?)?)$/i.test(String(value || '')) ? String(value) : '';
  }

  function metadata(info) {
    info = info || {};
    return {
      plot: clean(info.plot || info.description || info.overview),
      cast: clean(info.cast || info.actors),
      genre: clean(info.genre || info.genres || info.category),
      runtime: runtime(info)
    };
  }

  function epgText(value) {
    if (typeof value !== 'string') return '';
    var raw = value.trim();
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.length % 4 !== 0) return clean(raw);
    try {
      var bytes = atob(raw);
      var decoded = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes, function (letter) {
        return letter.charCodeAt(0);
      }));
      return /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(decoded) ? clean(raw) : clean(decoded);
    } catch (error) { return clean(raw); }
  }

  function programme(result, now) {
    var rows = result && result.epg_listings;
    if (!Array.isArray(rows)) return {};
    function seconds(value) {
      var secondsValue = Number(value);
      return secondsValue > 100000000000 ? secondsValue / 1000 : secondsValue;
    }
    var current = rows.find(function (row) {
      return row && (String(row.now_playing) === '1' ||
        seconds(row.start_timestamp) <= now && seconds(row.stop_timestamp || row.end_timestamp) > now);
    });
    if (!current) return {};
    var data = metadata(current);
    var length = seconds(current.stop_timestamp || current.end_timestamp) - seconds(current.start_timestamp);
    if (length > 0 && isFinite(length)) data.runtime = Math.max(1, Math.round(length / 60)) + ' min';
    data.programme = epgText(current.title);
    data.plot = epgText(current.description || current.plot);
    return data;
  }

  function details(profile, item) {
    if (item.kind === 'episode') return Promise.resolve(item.meta || {});
    if (item.kind === 'live') {
      return request(profile, 'get_short_epg', item.id, 'stream_id').then(function (result) {
        return programme(result, Date.now() / 1000);
      });
    }
    var series = item.kind === 'series';
    return request(profile, series ? 'get_series_info' : 'get_vod_info', item.id, series ? 'series_id' : 'vod_id')
      .then(function (result) { return metadata(result && result.info); });
  }

  function catalogue(profile, kind) {
    var spec = types[kind];
    return Promise.all([request(profile, spec[0]), request(profile, spec[1])]).then(function (result) {
      if (!Array.isArray(result[0]) || !Array.isArray(result[1])) throw new Error('This catalogue is unavailable.');
      var groups = result[0].map(function (row) {
        return { id: String(row.category_id), title: row.category_name || 'Category' };
      });
      var items = result[1].filter(function (row) { return row && row[spec[2]] != null; }).map(function (row) {
        return { id: String(row[spec[2]]), title: row.name || 'Untitled', group: String(row.category_id),
          ext: row.container_extension, kind: kind, meta: kind === 'live' ? {} : metadata(row),
          art: artwork(profile, kind === 'series' ? row.cover || row.stream_icon : row.stream_icon || row.cover) };
      });
      return { groups: groups, items: items };
    });
  }

  function episodes(profile, show) {
    return request(profile, 'get_series_info', show.id).then(function (result) {
      var seasons = result && result.episodes;
      var seriesMeta = metadata(result && result.info);
      if (!seasons || typeof seasons !== 'object') throw new Error('Episodes are unavailable.');
      return Object.keys(seasons).reduce(function (all, season) {
        var list = Array.isArray(seasons[season]) ? seasons[season] : [];
        return all.concat(list.filter(function (row) { return row && row.id != null; }).map(function (row) {
          var meta = metadata(row.info || row);
          meta.cast = meta.cast || seriesMeta.cast;
          meta.genre = meta.genre || seriesMeta.genre;
          return { kind: 'episode', id: String(row.id), ext: row.container_extension, meta: meta,
            art: artwork(profile, row.info && (row.info.movie_image || row.info.cover)) || show.art,
            title: 'S' + season + ' E' + (row.episode_num || '?') + ' · ' + (row.title || show.title) };
        }));
      }, []);
    });
  }

  function stream(profile, item) {
    if (item.sample) return 'sample.mp4';
    var folder = { live: 'live', movies: 'movie', episode: 'series' }[item.kind];
    if (!folder) throw new Error('Select an episode to play.');
    var ext = /^[a-z0-9]{1,8}$/i.test(item.ext || '') ? item.ext : (item.kind === 'live' ? 'm3u8' : 'mp4');
    return profile.server + '/' + folder + '/' + [profile.user, profile.password, item.id].map(encodeURIComponent).join('/') + '.' + ext;
  }

  function liveAlternatives(profile, item) {
    var primary = stream(profile, item);
    if (item.kind !== 'live' || item.sample) return [primary];
    return [primary].concat(['m3u8', 'ts'].map(function(ext) {
      return primary.replace(/\.[a-z0-9]{1,8}$/i, '.' + ext);
    }).filter(function(url, index, all) { return url !== primary && all.indexOf(url) === index; })).sort(function(a,b) { return Number(/\.m3u8$/i.test(b)) - Number(/\.m3u8$/i.test(a)); });
  }

  return { liveAlternatives: liveAlternatives, settings: settings, signIn: signIn, catalogue: catalogue, episodes: episodes, details: details, stream: stream };
}());
if (typeof module !== 'undefined') module.exports = Provider;
