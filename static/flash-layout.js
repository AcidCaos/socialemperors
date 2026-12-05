(function () {
    'use strict';

    var viewport = document.getElementById('flash-viewport');
    var toolbar = document.getElementById('flash-toolbar');
    var frame = document.getElementById('flash-container');
    var button = document.getElementById('flash-fullscreen');
    var root = document.documentElement;
    var expanded = false;
    var nativeFullscreen = false;
    var pageOverflow;
    var requestFullscreen = viewport.requestFullscreen || viewport.webkitRequestFullscreen ||
        viewport.webkitRequestFullScreen || viewport.mozRequestFullScreen || viewport.msRequestFullscreen;
    var exitFullscreen = document.exitFullscreen || document.webkitExitFullscreen ||
        document.webkitCancelFullScreen || document.mozCancelFullScreen || document.msExitFullscreen;

    function fullscreenElement() {
        return document.fullscreenElement || document.webkitFullscreenElement ||
            document.webkitCurrentFullScreenElement || document.mozFullScreenElement || document.msFullscreenElement;
    }

    function isViewportFullscreen() {
        var element = fullscreenElement();
        return element === viewport || Boolean(element && viewport.contains(element));
    }

    function fitFrame() {
        if (!expanded) return;
        var width = viewport.clientWidth;
        var height = Math.max(0, viewport.clientHeight - toolbar.offsetHeight);
        var frameWidth = Math.min(width, height * 760 / 600);
        var frameHeight = frameWidth * 600 / 760;
        frame.style.width = frameWidth + 'px';
        frame.style.height = frameHeight + 'px';
        frame.style.left = (width - frameWidth) / 2 + 'px';
        frame.style.top = toolbar.offsetHeight + (height - frameHeight) / 2 + 'px';
    }

    function setExpanded(value) {
        if (expanded === value) return;
        expanded = value;
        viewport.className = value ? 'is-expanded' : '';
        button.setAttribute('aria-pressed', value ? 'true' : 'false');
        button.textContent = value ? 'Salir de pantalla completa' : 'Pantalla completa';
        if (value) {
            pageOverflow = root.style.overflow;
            root.style.overflow = 'hidden';
            fitFrame();
            return;
        }
        root.style.overflow = pageOverflow || '';
        frame.style.width = '';
        frame.style.height = '';
        frame.style.left = '';
        frame.style.top = '';
    }

    function onFullscreenChange() {
        if (isViewportFullscreen()) {
            nativeFullscreen = true;
            setExpanded(true);
            fitFrame();
        } else if (nativeFullscreen) {
            nativeFullscreen = false;
            setExpanded(false);
        }
    }

    function leaveFullscreen() {
        if (!isViewportFullscreen()) {
            setExpanded(false);
        } else if (exitFullscreen) {
            try {
                var result = exitFullscreen.call(document);
                if (result && result.catch) result.catch(function () {});
            } catch (error) {
                // Keep fitting the scene while the browser remains fullscreen.
            }
        }
    }

    button.removeAttribute('hidden');
    button.addEventListener('click', function () {
        if (expanded) {
            leaveFullscreen();
            return;
        }
        setExpanded(true);
        if (requestFullscreen) {
            try {
                var result = requestFullscreen.call(viewport);
                if (result && result.catch) result.catch(function () {});
            } catch (error) {
                // The fixed viewport is already active if native fullscreen is blocked.
            }
        }
    });
    window.addEventListener('resize', fitFrame);
    document.addEventListener('keydown', function (event) {
        if (expanded && (event.key === 'Escape' || event.keyCode === 27)) leaveFullscreen();
    });
    var changeEvents = ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange'];
    for (var i = 0; i < changeEvents.length; i++) {
        document.addEventListener(changeEvents[i], onFullscreenChange);
    }

    var errorEvents = ['fullscreenerror', 'webkitfullscreenerror', 'mozfullscreenerror', 'MSFullscreenError'];
    for (var j = 0; j < errorEvents.length; j++) {
        document.addEventListener(errorEvents[j], function () {
            if (!nativeFullscreen) setExpanded(true);
        });
    }

    if (typeof window.leveledUp !== 'function') window.leveledUp = function () {};
    if (typeof window.getCrossData !== 'function') window.getCrossData = function () { return null; };
    if (typeof window.updateCrossData !== 'function') window.updateCrossData = function () { return null; };

    window.flashInitialized = function () {
        var player = document.getElementById('flash-player');
        if (!player || typeof player.setBrowserReady !== 'function') {
            player = document.getElementById('flash-player-fallback');
        }
        if (player && typeof player.setBrowserReady === 'function') player.setBrowserReady();
    };
}());
