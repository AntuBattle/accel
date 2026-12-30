/**
 * Trusted bridge code for the player of a card's MP4 recording
 * (docs/card-authoring.md, "Demo recordings"), spliced into
 * `FRAME_PICTURE_SCRIPT`: `drawPlayer(demo)` puts a `<video>` and its
 * controls where the figure's poster stood. The frame's policy admits the
 * recordings its own body names and no other source (`frameCsp`), so the
 * player loads nothing but them; a frame whose policy does not (the words
 * vehicle) fires the video's error, and the figure keeps today's Play button,
 * which opens the picture viewer.
 *
 * It plays only on the captain's own press: a body's script can reach the
 * `<video>`, so a `play` that no press of the player started is paused at
 * once. A press is a real event or one the bridge made for a touch or a
 * movement key of the captain's own (`heardFromPerson`), never one a script made.
 * Note, or N, pauses it and asks the host to open its frame in the picture viewer
 * for a note at that moment (docs/card-threads.md, "Noting a moment"); the host
 * sends back only the times and numbers of the notes it holds (`moments`), which
 * the seek bar shows as numbered markers a press seeks to, never the captain's words.
 * One pass, never looping; it pauses when the window hides
 * or the player leaves the view; one with sound pauses the others, and tells
 * the host (`sounding`) so no clip's strip or other sound plays beside it.
 */
export const FRAME_PLAYER_SCRIPT = `  var PLAYER_RATES = [0.5, 1, 1.5, 2];
  // The shortest step the frame-by-frame keys take: a demo plays at most 30 frames a second.
  var PLAYER_FRAME = 1 / 30;
  var players = [];
  function clock(seconds) {
    var whole = Math.max(0, Math.floor(seconds || 0));
    var rest = whole % 60;
    return Math.floor(whole / 60) + ":" + (rest < 10 ? "0" : "") + rest;
  }
  // The notes the host holds at a moment, as { part, of, at, number }: times and numbers only.
  var momentNotes = [];
  function redrawMoments() {
    for (var i = 0; i < players.length; i++) players[i].moments();
  }
  function pauseAllPlayers(except) {
    for (var i = 0; i < players.length; i++) {
      if (players[i] !== except) players[i].pause();
    }
  }
  listen.call(document, "visibilitychange", function () {
    if (document.hidden) pauseAllPlayers(null);
  });
  function playerButton(root, name, label, text) {
    var button = document.createElement("button");
    button.type = "button";
    button.setAttribute(name, "");
    button.setAttribute("aria-label", label);
    button.textContent = text;
    root.appendChild(button);
    return button;
  }
  function drawPlayer(demo) {
    var poster = demo.poster;
    var root = document.createElement("div");
    root.setAttribute("data-inf-player", "");
    root.setAttribute("role", "group");
    root.setAttribute("aria-label", "Demo player");
    root.tabIndex = 0;
    var video = document.createElement("video");
    video.preload = "metadata";
    video.playsInline = true;
    video.muted = !demo.sound;
    video.loop = false;
    video.tabIndex = -1;
    video.poster = poster.currentSrc || poster.src;
    var wide = Number(poster.getAttribute("width")) || poster.naturalWidth;
    var tall = Number(poster.getAttribute("height")) || poster.naturalHeight;
    if (wide > 0 && tall > 0) video.style.aspectRatio = wide + " / " + tall;
    root.appendChild(video);
    var bar = document.createElement("div");
    bar.setAttribute("data-inf-player-bar", "");
    root.appendChild(bar);
    var toggleButton = playerButton(bar, "data-inf-player-play", demo.sound ? "Play with sound" : "Play", "");
    var track = document.createElement("div");
    track.setAttribute("data-inf-player-track", "");
    bar.appendChild(track);
    var seek = document.createElement("input");
    seek.type = "range";
    seek.min = "0";
    seek.max = "1000";
    seek.step = "1";
    seek.value = "0";
    seek.setAttribute("data-inf-player-seek", "");
    seek.setAttribute("aria-label", "Seek");
    track.appendChild(seek);
    var markers = document.createElement("div");
    markers.setAttribute("data-inf-player-moments", "");
    track.appendChild(markers);
    var timeText = document.createElement("span");
    timeText.setAttribute("data-inf-player-time", "");
    bar.appendChild(timeText);
    var tools = document.createElement("div");
    tools.setAttribute("data-inf-player-tools", "");
    bar.appendChild(tools);
    var speedButton = playerButton(tools, "data-inf-player-speed", "Speed 1x", "1x");
    var noteButton = playerButton(tools, "data-inf-player-note", "Note this moment", "");
    noteButton.hidden = true;
    var fullButton = playerButton(tools, "data-inf-player-full", "Full screen", "");
    var sounding = false;
    // True only while a trusted press of this player starts a play.
    var pressed = false;
    var rate = 1;
    var player = { pause: function () { video.pause(); }, moments: drawMoments };
    players.push(player);
    function length() {
      return Number.isFinite(video.duration) && video.duration > 0 ? video.duration : demoMs(demo.figure) / 1000;
    }
    function tell(on) {
      if (!demo.sound || on === sounding) return;
      sounding = on;
      post({ type: "sounding", on: on });
    }
    function draw() {
      var playing = !video.paused && !video.ended;
      var label = video.ended ? "Replay" : playing ? "Pause" : demo.sound ? "Play with sound" : "Play";
      toggleButton.setAttribute("aria-label", label);
      toggleButton.setAttribute("data-state", video.ended ? "ended" : playing ? "playing" : "paused");
      var total = length();
      seek.value = total > 0 ? String(Math.round((video.currentTime / total) * 1000)) : "0";
      seek.setAttribute("aria-valuetext", clock(video.currentTime) + " of " + clock(total));
      timeText.textContent = clock(video.currentTime) + " / " + clock(total);
    }
    // Where this recording sits in the card, as a note names it: its part and which of its pictures.
    function place() {
      return withPart(poster, {});
    }
    function drawMoments() {
      noteButton.hidden = !caps.moments;
      markers.textContent = "";
      var mine = place();
      var total = length();
      if (!caps.moments || !(total > 0)) return;
      for (var i = 0; i < momentNotes.length; i++) {
        var held = momentNotes[i];
        if (held.part !== mine.part || (held.of || 0) !== (mine.of || 0)) continue;
        var marker = document.createElement("button");
        marker.type = "button";
        marker.setAttribute("data-inf-player-moment", "");
        marker.setAttribute("aria-label", "Note " + held.number + " at " + clock(held.at / 1000));
        marker.textContent = String(held.number);
        marker.style.left = Math.min(100, (held.at / 1000 / total) * 100) + "%";
        marker.setAttribute("data-at", String(held.at));
        if (held.sent) marker.setAttribute("data-sent", "");
        markers.appendChild(marker);
      }
    }
    function note() {
      if (!caps.moments) return;
      var at = video.currentTime;
      video.pause();
      showDemo(demo, false, at, true);
    }
    function seekTo(seconds) {
      var total = length();
      video.currentTime = Math.min(Math.max(0, seconds), total > 0 ? total : seconds);
      draw();
    }
    function start() {
      pauseAllPlayers(player);
      if (video.ended) video.currentTime = 0;
      pressed = true;
      var started = video.play();
      if (started && started.catch) started.catch(function () { pressed = false; });
    }
    function toggle() {
      if (video.paused || video.ended) start();
      else video.pause();
    }
    function fullScreen() {
      var at = video.currentTime;
      var playing = !video.paused && !video.ended;
      video.pause();
      showDemo(demo, playing, at, false);
    }
    // A play that no trusted press started - a body's own script calling it - is stopped.
    listen.call(video, "play", function () {
      if (!pressed) {
        video.pause();
        return;
      }
      pressed = false;
      tell(true);
      draw();
    });
    ["pause", "ended", "emptied", "abort"].forEach(function (type) {
      listen.call(video, type, function () { tell(false); draw(); });
    });
    ["timeupdate", "loadedmetadata", "durationchange", "seeked"].forEach(function (type) {
      listen.call(video, type, draw);
    });
    ["loadedmetadata", "durationchange"].forEach(function (type) {
      listen.call(video, type, drawMoments);
    });
    // Where the policy admits no media, or the file cannot be played, today's Play button opens the viewer.
    listen.call(video, "error", function () {
      tell(false);
      var at = players.indexOf(player);
      if (at >= 0) players.splice(at, 1);
      root.remove();
      poster.style.display = "";
      addPlayButton(demo);
    });
    listen.call(toggleButton, "click", function (event) {
      if (heardFromPerson(event)) toggle();
    });
    listen.call(video, "click", function (event) {
      if (heardFromPerson(event)) toggle();
    });
    listen.call(seek, "input", function (event) {
      if (heardFromPerson(event)) seekTo((Number(seek.value) / 1000) * length());
    });
    listen.call(speedButton, "click", function (event) {
      if (!heardFromPerson(event)) return;
      rate = PLAYER_RATES[(PLAYER_RATES.indexOf(rate) + 1) % PLAYER_RATES.length];
      video.playbackRate = rate;
      speedButton.textContent = rate + "x";
      speedButton.setAttribute("aria-label", "Speed " + rate + "x");
    });
    listen.call(noteButton, "click", function (event) {
      if (heardFromPerson(event)) note();
    });
    listen.call(markers, "click", function (event) {
      var marker = event.target.closest ? event.target.closest("[data-inf-player-moment]") : null;
      if (!marker || !heardFromPerson(event)) return;
      seekTo(Number(marker.getAttribute("data-at")) / 1000);
    });
    listen.call(fullButton, "click", function (event) {
      if (heardFromPerson(event)) fullScreen();
    });
    listen.call(root, "keydown", function (event) {
      if (!heardFromPerson(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      var key = event.key;
      var onButton = event.target !== root && event.target.tagName === "BUTTON";
      var handled = true;
      if (key === " " && onButton) return;
      if (key === " " || key === "k" || key === "K") toggle();
      else if (key === "ArrowLeft") seekTo(video.currentTime - 5);
      else if (key === "ArrowRight") seekTo(video.currentTime + 5);
      else if (key === "j" || key === "J") seekTo(video.currentTime - 10);
      else if (key === "l" || key === "L") seekTo(video.currentTime + 10);
      else if (key === "," && video.paused) seekTo(video.currentTime - PLAYER_FRAME);
      else if (key === "." && video.paused) seekTo(video.currentTime + PLAYER_FRAME);
      else if (key === "Home") seekTo(0);
      else if (key === "End") seekTo(length());
      else if (key === "f" || key === "F") fullScreen();
      else if ((key === "n" || key === "N") && caps.moments) note();
      else handled = false;
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    });
    if (typeof IntersectionObserver === "function") {
      new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
          if (!entries[i].isIntersecting) video.pause();
        }
      }).observe(root);
    }
    poster.style.display = "none";
    poster.insertAdjacentElement("afterend", root);
    video.src = demo.src;
    draw();
    drawMoments();
  }
`;
