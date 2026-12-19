// Build on Omarchy: make keymap-bksp LDLIBS=-lwayland-client
// A seat event goes through the active IME before the focused client. Keep
// KEY_BACKSPACE's physical code too: a BackSpace keysym on Esc isn't enough.
#define _GNU_SOURCE
#include <linux/input-event-codes.h>
#include <stdint.h>
#include <string.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>
#include <wayland-client.h>

// The virtual-keyboard-v1 extension isn't shipped in wayland-protocols.
static const struct wl_message keyboard_requests[] = {
    {"keymap", "uhu", NULL}, {"key", "uuu", NULL},
    {"modifiers", "uuuu", NULL}, {"destroy", "", NULL},
};
static const struct wl_interface keyboard = {
    "zwp_virtual_keyboard_v1", 1, 4, keyboard_requests, 0, NULL,
};
static const struct wl_interface *create_types[] = {&wl_seat_interface, &keyboard};
static const struct wl_message create = {"create_virtual_keyboard", "on", create_types};
static const struct wl_interface manager = {
    "zwp_virtual_keyboard_manager_v1", 1, 1, &create, 0, NULL,
};
static struct wl_proxy *seat, *factory;

static void global(void *data, struct wl_registry *registry, uint32_t id,
                   const char *name, uint32_t version) {
    (void)data;
    (void)version;
    if (!factory && !strcmp(name, manager.name))
        factory = wl_registry_bind(registry, id, &manager, 1);
    if (!seat && !strcmp(name, wl_seat_interface.name))
        seat = wl_registry_bind(registry, id, &wl_seat_interface, 1);
}

int main(void) {
    static const struct wl_registry_listener listener = {.global = global};
    struct wl_display *display = wl_display_connect(NULL);
    if (!display) return 1;
    struct wl_registry *registry = wl_display_get_registry(display);
    wl_registry_add_listener(registry, &listener, NULL);
    if (wl_display_roundtrip(display) < 0 || !seat || !factory) return 1;

    // A separate, complete keymap lets the IME process an unmodified key
    // even while the physical keyboard still has the Caps layer depressed.
    static const char map[] =
        "xkb_keymap {"
        "xkb_keycodes { include \"evdev+aliases(qwerty)\" };"
        "xkb_types { include \"complete\" };"
        "xkb_compatibility { include \"complete\" };"
        "xkb_symbols { include \"pc+us+inet(evdev)\" };"
        "};";
    int fd = memfd_create("backspace", MFD_CLOEXEC);
    if (fd < 0 || write(fd, map, sizeof(map)) != sizeof(map)) return 1;
    struct wl_proxy *kbd = wl_proxy_marshal_constructor(factory, 0, &keyboard, seat, NULL);
    wl_proxy_marshal(kbd, 0, WL_KEYBOARD_KEYMAP_FORMAT_XKB_V1, fd, (uint32_t)sizeof(map));
    close(fd);
    if (wl_display_roundtrip(display) < 0) return 1;

    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    uint32_t ms = now.tv_sec * 1000 + now.tv_nsec / 1000000;
    wl_proxy_marshal(kbd, 1, ms, KEY_BACKSPACE, WL_KEYBOARD_KEY_STATE_PRESSED);
    wl_proxy_marshal(kbd, 1, ms, KEY_BACKSPACE, WL_KEYBOARD_KEY_STATE_RELEASED);
    wl_proxy_marshal(kbd, 3);
    int result = wl_display_roundtrip(display);
    wl_display_disconnect(display);
    return result < 0;
}
