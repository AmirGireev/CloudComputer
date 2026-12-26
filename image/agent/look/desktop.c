// Tidies the menus of the desktop, the search, the dock and the clock, puts the desktop icons in order and lets the dock follow what is pinned.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <gio/gdesktopappinfo.h>
#include <gtk/gtk.h>
#include <stdlib.h>
#include <string.h>

#define DOCKS "/opt/cloudpc/agent/docks.py"
#define LABEL 2
#define ROW 3
#define COL 4
#define MOST 200

static const char *HIDDEN[] = {"Create Launcher...", "Create URL Link...", "Create Document", "Arrange Desktop Icons", NULL};
static const char *ORDER[] = {"Text document", "Word document", "Spreadsheet", "Presentation", NULL};
// A column below zero counts from the right.
typedef struct { const char *name; int row, col; } Place;
static const Place PLACES[] = {
    {"Trash", 0, 0}, {"Google Chrome", 1, 0}, {"Visual Studio Code", 2, 0}, {"DeckCraft", 0, 1}, {"GridCraft", 1, 1}, {"WordCraft", 2, 1}, {"Home", 0, -1},
};
static gboolean dropping = FALSE, settling = FALSE, waiting = FALSE, telling = FALSE;
static enum { OTHER, PANEL, SEARCH, DOCK } program = OTHER;
static char *dock_number = NULL;

static char *own_file(const char *name) { return g_build_filename(g_get_home_dir(), ".config", name, NULL); }

static GtkLabel *label_of(GtkWidget *widget) {
    if (GTK_IS_LABEL(widget)) return GTK_LABEL(widget);
    GtkLabel *found = NULL;
    if (GTK_IS_CONTAINER(widget)) {
        GList *children = gtk_container_get_children(GTK_CONTAINER(widget));
        for (GList *child = children; child && !found; child = child->next) found = label_of(child->data);
        g_list_free(children);
    }
    return found;
}

static const char *text_of(GtkWidget *item) {
    GtkLabel *label = label_of(item);
    return label ? gtk_label_get_text(label) : "";
}

static void rename_item(GtkWidget *item, const char *text) {
    GtkLabel *label = item ? label_of(item) : NULL;
    if (label) gtk_label_set_text(label, text);
}

static GtkWidget *item_named(GList *items, const char *text) {
    for (; items; items = items->next) if (!strcmp(text_of(items->data), text)) return items->data;
    return NULL;
}

static void hide_item(GtkWidget *item) {
    if (item) gtk_widget_hide(item);
}

static void hide_lines(GtkMenuShell *menu) {
    GList *now = gtk_container_get_children(GTK_CONTAINER(menu));
    GtkWidget *last = NULL;
    for (GList *item = now; item; item = item->next) {
        if (GTK_IS_SEPARATOR_MENU_ITEM(item->data)) gtk_widget_set_visible(item->data, last && !GTK_IS_SEPARATOR_MENU_ITEM(last));
        if (gtk_widget_get_visible(item->data)) last = item->data;
    }
    if (last && GTK_IS_SEPARATOR_MENU_ITEM(last)) gtk_widget_hide(last);
    g_list_free(now);
}

static void run_docks(const char *what, const char *one, const char *two) {
    const char *command[] = {"python3", DOCKS, what, one, two, NULL};
    g_spawn_async(NULL, (char **)command, NULL, G_SPAWN_SEARCH_PATH, NULL, NULL, NULL, NULL);
}

static char *setting(const char *file, const char *name) {
    char *path = own_file(file), *text = NULL, *found = NULL;
    g_file_get_contents(path, &text, NULL, NULL);
    char **lines = g_strsplit(text ? text : "", "\n", -1);
    for (int i = 0; lines[i] && !found; i++) if (g_str_has_prefix(lines[i], name) && lines[i][strlen(name)] == '=') found = g_strdup(lines[i] + strlen(name) + 1);
    g_strfreev(lines);
    g_free(text);
    g_free(path);
    return found;
}

static gboolean pinned(const char *app, gboolean by_name) {
    char *list = setting("xfce4/panel/docklike-3.rc", "pinned");
    char **pins = g_strsplit(list ? list : "", ";", -1);
    gboolean found = FALSE;
    for (int i = 0; pins[i] && !found; i++) {
        if (!*pins[i]) continue;
        if (!by_name) {
            found = !strcmp(pins[i], app);
            continue;
        }
        char *file = g_strconcat(pins[i], ".desktop", NULL);
        GDesktopAppInfo *info = g_desktop_app_info_new(file);
        found = info && !strcmp(g_app_info_get_display_name(G_APP_INFO(info)), app);
        g_clear_object(&info);
        g_free(file);
    }
    g_strfreev(pins);
    g_free(list);
    return found;
}

static const char *pin_text(gboolean there) { return there ? "Remove from the dock" : "Pin to the dock"; }

static void pin_clicked(GtkWidget *item, gpointer app) {
    (void)item;
    run_docks("pin", app, NULL);
}

static void tidy_program(GtkMenuShell *menu, GList *items, GtkWidget *edit) {
    GFile *file = g_object_get_data(G_OBJECT(edit), "xfdesktop-file-icon-manager-file");
    char *name = file ? g_file_get_basename(file) : NULL;
    rename_item(item_named(items, "Execute"), "Open");
    hide_item(edit);
    hide_item(item_named(items, "Create Archive..."));
    hide_item(item_named(items, "Set Default Application..."));
    GtkWidget *others = item_named(items, "Open With");
    if (others) {
        GList *inside = gtk_container_get_children(GTK_CONTAINER(gtk_menu_item_get_submenu(GTK_MENU_ITEM(others))));
        GtkWidget *other = item_named(inside, "Open With Other Application...");
        if (other) {
            int at = g_list_index(items, others);
            gtk_container_remove(GTK_CONTAINER(gtk_widget_get_parent(other)), g_object_ref(other));
            gtk_menu_shell_insert(menu, other, at);
            g_object_unref(other);
        }
        hide_item(others);
        g_list_free(inside);
    }
    for (GList *item = items; item; item = item->next) if (g_str_has_prefix(text_of(item->data), "Open With \"")) gtk_widget_hide(item->data);
    GDesktopAppInfo *info = name ? g_desktop_app_info_new(name) : NULL;
    if (info) {
        char *app = g_strndup(name, strlen(name) - strlen(".desktop"));
        GtkWidget *pin = gtk_menu_item_new_with_label(pin_text(pinned(app, FALSE)));
        g_signal_connect_data(pin, "activate", G_CALLBACK(pin_clicked), app, (GClosureNotify)(void (*)(void))g_free, 0);
        gtk_widget_show(pin);
        gtk_menu_shell_insert(menu, pin, g_list_index(items, item_named(items, "Open")) + 1);
        g_object_unref(info);
    }
    g_free(name);
}

static void hide_unpacking(GList *items) {
    if (!items || strstr(text_of(items->data), "Xarchiver")) return;
    for (; items; items = items->next) {
        const char *text = text_of(items->data);
        if (!strcmp(text, "Extract Here") || !strcmp(text, "Extract To...") || !strcmp(text, "Open With \"Xarchiver\"")) gtk_widget_hide(items->data);
    }
}

static void tidy_background(GtkMenuShell *menu, GList *items, GtkWidget *documents, GtkWidget *folder) {
    for (int i = 0; HIDDEN[i]; i++) hide_item(item_named(items, HIDDEN[i]));
    rename_item(folder, "New folder");
    rename_item(item_named(items, "Open in New Window"), "Show in Files");
    rename_item(item_named(items, "Desktop Settings..."), "Change background");
    gtk_container_remove(GTK_CONTAINER(menu), g_object_ref(folder));
    gtk_menu_shell_insert(menu, folder, 0);
    g_object_unref(folder);

    GtkWidget *more = gtk_menu_item_get_submenu(GTK_MENU_ITEM(documents));
    GList *kinds = more ? gtk_container_get_children(GTK_CONTAINER(more)) : NULL;
    int at = 1;
    for (int i = 0; ORDER[i]; i++) {
        GtkWidget *item = item_named(kinds, ORDER[i]);
        if (!item) continue;
        char *name = g_strdup_printf("New %s", ORDER[i]);
        if (strcmp(ORDER[i], "Word document")) name[4] = g_ascii_tolower(name[4]);
        gtk_container_remove(GTK_CONTAINER(more), g_object_ref(item));
        gtk_menu_shell_insert(menu, item, at++);
        g_object_unref(item);
        rename_item(item, name);
        g_free(name);
    }
    g_list_free(kinds);
    GtkWidget *line = gtk_separator_menu_item_new();
    gtk_widget_show(line);
    gtk_menu_shell_insert(menu, line, at);
}

static void tidy_desktop(GtkMenuShell *menu) {
    GList *items = gtk_container_get_children(GTK_CONTAINER(menu));
    GtkWidget *documents = item_named(items, "Create Document"), *folder = item_named(items, "Create Folder..."), *edit = item_named(items, "Edit Launcher");
    if (documents && folder) tidy_background(menu, items, documents, folder);
    else {
        hide_unpacking(items);
        if (edit) tidy_program(menu, items, edit);
    }
    GtkWidget *trash = item_named(items, "Move to Trash");
    if (trash) {
        hide_item(item_named(items, "Delete"));
        rename_item(trash, "Delete");
    }
    g_list_free(items);
    hide_lines(menu);
}

static void tidy_search(GtkMenuShell *menu) {
    GList *items = gtk_container_get_children(GTK_CONTAINER(menu));
    GtkWidget *pin = item_named(items, "Add to Panel");
    if (!pin) pin = item_named(items, pin_text(FALSE));
    if (!pin) pin = item_named(items, pin_text(TRUE));
    if (pin) {
        rename_item(pin, pin_text(pinned(text_of(items->data), TRUE)));
        hide_item(item_named(items, "Hide Application"));
        hide_item(item_named(items, "Edit Application..."));
        hide_item(item_named(items, "Add to Autostart"));
        hide_item(item_named(items, "Remove from Autostart"));
        hide_lines(menu);
    }
    g_list_free(items);
}

static void place_clicked(GtkCheckMenuItem *item, gpointer value) {
    if (!gtk_check_menu_item_get_active(item)) return;
    const char *name = g_object_get_data(G_OBJECT(item), "cloudpc-name");
    run_docks("set", name, value);
}

static void add_choice(GtkWidget *menu, const char *name, const char *usual, const char *const *values, const char *const *texts) {
    GSList *group = NULL;
    char *saved = setting("cloudpc/dock", name);
    for (int i = 0; values[i]; i++) {
        GtkWidget *item = gtk_radio_menu_item_new_with_label(group, texts[i]);
        group = gtk_radio_menu_item_get_group(GTK_RADIO_MENU_ITEM(item));
        gtk_check_menu_item_set_active(GTK_CHECK_MENU_ITEM(item), !strcmp(saved ? saved : usual, values[i]));
        g_object_set_data(G_OBJECT(item), "cloudpc-name", (gpointer)name);
        g_signal_connect(item, "toggled", G_CALLBACK(place_clicked), (gpointer)values[i]);
        gtk_menu_shell_append(GTK_MENU_SHELL(menu), item);
    }
    g_free(saved);
}

static void tidy_part(GtkMenuShell *menu) {
    static const char *const SIDES[] = {"bottom", "left", "right", "top", NULL}, *const WHERE[] = {"Dock at the bottom", "Dock on the left", "Dock on the right", "Dock at the top", NULL};
    static const char *const SIZES[] = {"small", "medium", "large", NULL}, *const NAMES[] = {"Small", "Medium", "Large", NULL};
    GList *items = gtk_container_get_children(GTK_CONTAINER(menu));
    for (GList *item = items; item; item = item->next) if (strcmp(text_of(item->data), "Properties")) gtk_widget_hide(item->data);
    GtkWidget *panel = g_object_get_data(G_OBJECT(menu), "cloudpc-panel");
    if (!panel) {
        panel = gtk_image_menu_item_new_with_label("Panel preferences");
        gtk_image_menu_item_set_image(GTK_IMAGE_MENU_ITEM(panel), gtk_image_new_from_icon_name("preferences-system", GTK_ICON_SIZE_MENU));
        gtk_menu_shell_append(menu, panel);
        g_object_set_data(G_OBJECT(menu), "cloudpc-panel", panel);
    }
    GtkWidget *more = gtk_menu_new();
    add_choice(more, "side", "bottom", SIDES, WHERE);
    gtk_menu_shell_append(GTK_MENU_SHELL(more), gtk_separator_menu_item_new());
    add_choice(more, "size", "medium", SIZES, NAMES);
    gtk_menu_item_set_submenu(GTK_MENU_ITEM(panel), more);
    gtk_widget_show_all(panel);
    gtk_widget_show_all(more);
    g_list_free(items);
}

static gboolean is_part(GtkMenu *menu) {
    GList *items = gtk_container_get_children(GTK_CONTAINER(menu));
    int found = 0;
    for (GList *item = items; item; item = item->next) found += !strcmp(text_of(item->data), "Move") || !strcmp(text_of(item->data), "Remove");
    g_list_free(items);
    return found == 2;
}

static void pin_changed(GtkWidget *item, gpointer pin) {
    (void)item;
    gtk_menu_item_activate(GTK_MENU_ITEM(pin));
}

static void tidy_dock(GtkMenuShell *menu) {
    GList *items = gtk_container_get_children(GTK_CONTAINER(menu));
    GtkWidget *pin = NULL, *gone = item_named(items, "Remove");
    for (GList *item = items; item && !pin; item = item->next) if (GTK_IS_CHECK_MENU_ITEM(item->data)) pin = item->data;
    for (GList *item = items; item; item = item->next) if (item->data != gone) gtk_widget_hide(item->data);
    rename_item(gone, pin_text(TRUE));
    if (pin) {
        GtkWidget *plain = gtk_menu_item_new_with_label(pin_text(gtk_check_menu_item_get_active(GTK_CHECK_MENU_ITEM(pin))));
        g_signal_connect(plain, "activate", G_CALLBACK(pin_changed), pin);
        gtk_widget_show(plain);
        gtk_menu_shell_prepend(menu, plain);
    }
    g_list_free(items);
}

// Only the icons and the clock have a menu. The search and the empty places of the dock would offer to take the dock apart.
static gboolean tidy(GtkMenu *menu) {
    gboolean part = is_part(menu);
    if (part && (program == SEARCH || program == DOCK)) return FALSE;
    if (!part && program == PANEL) return FALSE;
    if (part) tidy_part(GTK_MENU_SHELL(menu));
    else if (program == DOCK) tidy_dock(GTK_MENU_SHELL(menu));
    else tidy_search(GTK_MENU_SHELL(menu));
    return TRUE;
}

void gtk_menu_popup_at_pointer(GtkMenu *menu, const GdkEvent *event) {
    static void (*real)(GtkMenu *, const GdkEvent *);
    if (!real) real = dlsym(RTLD_NEXT, "gtk_menu_popup_at_pointer");
    if (tidy(menu)) real(menu, event);
}

void gtk_menu_popup_at_widget(GtkMenu *menu, GtkWidget *widget, GdkGravity one, GdkGravity two, const GdkEvent *event) {
    static void (*real)(GtkMenu *, GtkWidget *, GdkGravity, GdkGravity, const GdkEvent *);
    if (!real) real = dlsym(RTLD_NEXT, "gtk_menu_popup_at_widget");
    if (tidy(menu)) real(menu, widget, one, two, event);
}

gboolean xfce_gtk_menu_popup_until_mapped(GtkMenu *menu, GtkWidget *shell, GtkWidget *item, GtkMenuPositionFunc place, gpointer data, guint button, guint32 time) {
    static gboolean (*real)(GtkMenu *, GtkWidget *, GtkWidget *, GtkMenuPositionFunc, gpointer, guint, guint32);
    if (!real) real = dlsym(RTLD_NEXT, "xfce_gtk_menu_popup_until_mapped");
    tidy_desktop(GTK_MENU_SHELL(menu));
    return real(menu, shell, item, place, data, button, time);
}

// The search asks the panel for a new starter here. It is pinned to the dock instead, because a loose starter would stay beside it.
GVariant *g_dbus_proxy_call_sync(GDBusProxy *proxy, const char *method, GVariant *values, GDBusCallFlags flags, int wait, GCancellable *stop, GError **problem) {
    static GVariant *(*real)(GDBusProxy *, const char *, GVariant *, GDBusCallFlags, int, GCancellable *, GError **);
    if (!real) real = dlsym(RTLD_NEXT, "g_dbus_proxy_call_sync");
    if (strcmp(method, "AddNewItem")) return real(proxy, method, values, flags, wait, stop, problem);
    char **names = NULL;
    g_variant_ref_sink(values);
    g_variant_get(values, "(s^as)", NULL, &names);
    if (names && names[0]) {
        char *app = g_str_has_suffix(names[0], ".desktop") ? g_strndup(names[0], strlen(names[0]) - strlen(".desktop")) : g_strdup(names[0]);
        run_docks("pin", app, NULL);
        g_free(app);
    }
    g_strfreev(names);
    g_variant_unref(values);
    return g_variant_ref_sink(g_variant_new("()"));
}

static gboolean dropped(gpointer nothing) {
    (void)nothing;
    dropping = FALSE;
    return G_SOURCE_REMOVE;
}

GdkDragAction gdk_drag_context_get_actions(GdkDragContext *context) {
    static GdkDragAction (*real)(GdkDragContext *);
    if (!real) real = dlsym(RTLD_NEXT, "gdk_drag_context_get_actions");
    if (!dropping) g_idle_add_full(G_PRIORITY_HIGH, dropped, NULL, NULL);
    dropping = TRUE;
    return real(context);
}

gboolean g_content_type_equals(const gchar *one, const gchar *other) {
    static gboolean (*real)(const gchar *, const gchar *);
    if (!real) real = dlsym(RTLD_NEXT, "g_content_type_equals");
    return !(dropping && !strcmp(other, "application/x-desktop")) && real(one, other);
}

typedef struct { GtkTreeIter iter; char *name; int row, col, to_row, to_col; } Icon;

static Icon *icon_at(Icon *icons, int count, int row, int col, gboolean goal) {
    for (int i = 0; i < count; i++) if ((goal ? icons[i].to_row : icons[i].row) == row && (goal ? icons[i].to_col : icons[i].col) == col) return &icons[i];
    return NULL;
}

static gboolean free_cell(Icon *icons, int count, int rows, int cols, int *row, int *col) {
    for (*col = 0; *col < cols; ++*col) for (*row = 0; *row < rows; ++*row) if (!icon_at(icons, count, *row, *col, TRUE) && !icon_at(icons, count, *row, *col, FALSE)) return TRUE;
    return FALSE;
}

static void move_icon(GtkWidget *view, Icon *icon, int row, int col) {
    icon->row = row;
    icon->col = col;
    g_signal_emit_by_name(view, "icon-moved", view, &icon->iter, row, col);
}

static const Place *place_of(const char *name) {
    for (guint i = 0; name && i < G_N_ELEMENTS(PLACES); i++) if (!strcmp(name, PLACES[i].name)) return &PLACES[i];
    return NULL;
}

// Our icons go back to their places whenever the desktop changes its size, except for those that somebody put elsewhere.
static char **moved_icons(void) {
    char *path = own_file("cloudpc/icons-moved"), *text = NULL;
    g_file_get_contents(path, &text, NULL, NULL);
    char **names = g_strsplit(text ? text : "", "\n", -1);
    g_free(text);
    g_free(path);
    return names;
}

static void remember_moved(const char *name, gboolean moved) {
    char *path = own_file("cloudpc/icons-moved"), *folder = g_path_get_dirname(path), **names = moved_icons();
    GString *text = g_string_new(NULL);
    for (char **one = names; *one; one++) if (**one && strcmp(*one, name)) g_string_append_printf(text, "%s\n", *one);
    if (moved) g_string_append_printf(text, "%s\n", name);
    g_mkdir_with_parents(folder, 0755);
    g_file_set_contents(path, text->str, -1, NULL);
    g_string_free(text, TRUE);
    g_strfreev(names);
    g_free(folder);
    g_free(path);
}

static void arrange(GtkWidget *view, GtkTreeModel *model, int rows, int cols) {
    Icon icons[MOST];
    int count = 0;
    char **elsewhere = moved_icons();
    GtkTreeIter iter;
    for (gboolean more = gtk_tree_model_get_iter_first(model, &iter); more && count < MOST; more = gtk_tree_model_iter_next(model, &iter)) {
        Icon *icon = &icons[count++];
        icon->iter = iter;
        gtk_tree_model_get(model, &iter, LABEL, &icon->name, ROW, &icon->row, COL, &icon->col, -1);
        icon->to_row = icon->to_col = -1;
        const Place *place = place_of(icon->name);
        if (!place || g_strv_contains((const char *const *)elsewhere, icon->name)) continue;
        int col = place->col < 0 ? cols + place->col : place->col;
        if (place->row < rows && (place->col < 0 || col < cols - 1)) icon->to_row = place->row, icon->to_col = col;
    }
    for (int i = 0; i < count; i++) if (icons[i].to_row < 0 && !icon_at(icons, count, icons[i].row, icons[i].col, TRUE)) icons[i].to_row = icons[i].row, icons[i].to_col = icons[i].col;
    for (int i = 0; i < count; i++) if (icons[i].to_row < 0) {
        int row, col;
        if (free_cell(icons, count, rows, cols, &row, &col)) icons[i].to_row = row, icons[i].to_col = col;
        else icons[i].to_row = icons[i].row, icons[i].to_col = icons[i].col;
    }
    for (int round = 0; round < 2 * count; round++) {
        Icon *stuck = NULL;
        gboolean moved = FALSE;
        for (int i = 0; i < count; i++) {
            if (icons[i].row == icons[i].to_row && icons[i].col == icons[i].to_col) continue;
            if (icon_at(icons, count, icons[i].to_row, icons[i].to_col, FALSE)) stuck = &icons[i];
            else move_icon(view, &icons[i], icons[i].to_row, icons[i].to_col), moved = TRUE;
        }
        int row, col;
        if (!stuck) break;
        if (!moved) {
            if (!free_cell(icons, count, rows, cols, &row, &col)) break;
            move_icon(view, stuck, row, col);
        }
    }
    for (int i = 0; i < count; i++) g_free(icons[i].name);
    g_strfreev(elsewhere);
}

static gboolean settle(gpointer view) {
    GtkTreeModel *model = NULL;
    int rows = GPOINTER_TO_INT(g_object_get_data(view, "cloudpc-rows")), cols = GPOINTER_TO_INT(g_object_get_data(view, "cloudpc-cols"));
    g_object_get(view, "model", &model, NULL);
    waiting = FALSE;
    if (model && rows > 0 && cols > 1) arrange(view, model, rows, cols);
    g_clear_object(&model);
    settling = FALSE;
    return G_SOURCE_REMOVE;
}

static void settle_soon(gpointer view) {
    settling = TRUE;
    if (waiting) return;
    waiting = TRUE;
    g_idle_add_full(G_PRIORITY_HIGH_IDLE, settle, g_object_ref(view), g_object_unref);
}

static void view_resized(GtkWidget *view, int rows, int cols, gpointer nothing) {
    (void)nothing;
    g_object_set_data(G_OBJECT(view), "cloudpc-rows", GINT_TO_POINTER(rows));
    g_object_set_data(G_OBJECT(view), "cloudpc-cols", GINT_TO_POINTER(cols));
    settle_soon(view);
}

static void view_filled(GObject *view, GParamSpec *what, gpointer nothing) {
    (void)what, (void)nothing;
    settle_soon(view);
}

static void icon_moved(GtkWidget *view, GtkWidget *from, GtkTreeIter *iter, int row, int col, gpointer nothing) {
    (void)nothing;
    GtkTreeModel *model = NULL;
    char *name = NULL;
    if (settling) return;
    g_object_get(from, "model", &model, NULL);
    if (model) gtk_tree_model_get(model, iter, LABEL, &name, -1);
    const Place *place = place_of(name);
    int cols = GPOINTER_TO_INT(g_object_get_data(G_OBJECT(view), "cloudpc-cols"));
    if (place) remember_moved(name, row != place->row || col != (place->col < 0 ? cols + place->col : place->col));
    g_free(name);
    g_clear_object(&model);
}

gulong g_signal_connect_data(gpointer from, const gchar *signal, GCallback handler, gpointer data, GClosureNotify gone, GConnectFlags flags) {
    static gulong (*real)(gpointer, const gchar *, GCallback, gpointer, GClosureNotify, GConnectFlags);
    if (!real) real = dlsym(RTLD_NEXT, "g_signal_connect_data");
    gulong number = real(from, signal, handler, data, gone, flags);
    if (!strcmp(signal, "end-grid-resize")) {
        real(from, "start-grid-resize", G_CALLBACK(view_resized), NULL, NULL, 0);
        real(from, "notify::model", G_CALLBACK(view_filled), NULL, NULL, 0);
        real(from, "icon-moved", G_CALLBACK(icon_moved), NULL, NULL, 0);
    }
    return number;
}

static void *docklike(void) { return dlopen("/usr/lib/x86_64-linux-gnu/xfce4/panel/plugins/libdocklike.so", RTLD_LAZY | RTLD_NOLOAD); }

// While an icon is dragged it changes places with the ones it passes. The new order is saved when it is let go.
static void drag_to(GtkWidget *button, GtkWidget *box, double x, double y) {
    gboolean upright = gtk_orientable_get_orientation(GTK_ORIENTABLE(box)) == GTK_ORIENTATION_VERTICAL;
    GList *buttons = gtk_container_get_children(GTK_CONTAINER(box)), *shown = NULL;
    int first = G_MAXINT, last = 0, left = 0, top = 0;
    for (GList *one = buttons; one; one = one->next) {
        GtkAllocation place;
        if (!gtk_widget_get_visible(one->data)) continue;
        shown = g_list_append(shown, one->data);
        gtk_widget_get_allocation(one->data, &place);
        int start = upright ? place.y : place.x;
        first = MIN(first, start);
        last = MAX(last, start + (upright ? place.height : place.width));
    }
    gdk_window_get_origin(gtk_widget_get_window(box), &left, &top);
    int count = g_list_length(shown), to = last > first ? (int)(((upright ? y - top : x - left) - first) * count / (last - first)) : 0;
    gpointer there = g_list_nth_data(shown, CLAMP(to, 0, count - 1));
    if (there && there != button) gtk_box_reorder_child(GTK_BOX(box), button, g_list_index(buttons, there));
    g_list_free(shown);
    g_list_free(buttons);
}

static gboolean dock_event(GtkWidget *button, GdkEvent *event, gpointer box) {
    static GtkWidget *held = NULL;
    static gboolean dragged = FALSE;
    static double x, y;
    if (event->type == GDK_BUTTON_PRESS) {
        held = event->button.button == GDK_BUTTON_PRIMARY ? button : NULL;
        dragged = FALSE;
        x = event->button.x_root, y = event->button.y_root;
    } else if (event->type == GDK_MOTION_NOTIFY && held == button && event->motion.state & GDK_BUTTON1_MASK) {
        if (!dragged && !gtk_drag_check_threshold(button, x, y, event->motion.x_root, event->motion.y_root)) return FALSE;
        if (!dragged) gtk_widget_set_opacity(button, 0.6);
        dragged = TRUE;
        drag_to(button, box, event->motion.x_root, event->motion.y_root);
        return TRUE;
    } else if (event->type == GDK_BUTTON_RELEASE && held == button) {
        held = NULL;
        if (!dragged) return FALSE;
        gtk_widget_set_opacity(button, 1);
        void (*save)(void) = dlsym(docklike(), "_ZN4Dock10savePinnedEv");
        if (save) save();
        return TRUE;
    }
    return FALSE;
}

static void let_drag(GtkWidget *button, gpointer box) {
    gtk_widget_add_events(button, GDK_BUTTON1_MOTION_MASK);
    g_signal_connect(button, "event", G_CALLBACK(dock_event), box);
}

static void dock_added(GtkWidget *box, GtkWidget *button, gpointer nothing) {
    (void)nothing;
    let_drag(button, box);
}

static gboolean draw_dock(gpointer nothing) {
    (void)nothing;
    void *dock = docklike();
    void (*load)(void) = dock ? dlsym(dock, "_ZN8Settings4initEv") : NULL, (*draw)(void) = dock ? dlsym(dock, "_ZN4Dock10drawGroupsEv") : NULL;
    void (*size)(int) = dock ? dlsym(dock, "_ZN4Dock13onPanelResizeEi") : NULL;
    waiting = FALSE;
    if (load && size && draw) load(), size(-1), draw();
    return G_SOURCE_REMOVE;
}

static gboolean tell_others(gpointer nothing) {
    (void)nothing;
    telling = FALSE;
    run_docks("follow", dock_number, NULL);
    return G_SOURCE_REMOVE;
}

static void pins_changed(GFileMonitor *monitor, GFile *file, GFile *other, GFileMonitorEvent event, gpointer nothing) {
    (void)monitor, (void)file, (void)other, (void)nothing;
    if (telling || event == G_FILE_MONITOR_EVENT_DELETED) return;
    telling = TRUE;
    g_timeout_add(200, tell_others, NULL);
}

static void dock_changed(GFileMonitor *monitor, GFile *file, GFile *other, GFileMonitorEvent event, gpointer nothing) {
    (void)monitor, (void)file, (void)other, (void)nothing;
    if (waiting || event == G_FILE_MONITOR_EVENT_DELETED) return;
    waiting = TRUE;
    g_timeout_add(120, draw_dock, NULL);
}

static void watch(const char *name, GCallback changed) {
    char *path = own_file(name);
    GFile *file = g_file_new_for_path(path);
    GFileMonitor *monitor = g_file_monitor_file(file, G_FILE_MONITOR_NONE, NULL, NULL);
    if (monitor) g_signal_connect(monitor, "changed", changed, NULL);
    g_object_unref(file);
    g_free(path);
}

static gboolean follow_dock(gpointer nothing) {
    (void)nothing;
    char *pins = g_strdup_printf("xfce4/panel/docklike-%s.rc", dock_number);
    watch("cloudpc/dock", G_CALLBACK(dock_changed));
    watch(pins, G_CALLBACK(pins_changed));
    g_free(pins);
    GtkWidget **box = docklike() ? dlsym(docklike(), "_ZN4Dock4mBoxE") : NULL;
    if (box && *box) {
        gtk_container_foreach(GTK_CONTAINER(*box), let_drag, *box);
        g_signal_connect(*box, "add", G_CALLBACK(dock_added), NULL);
    }
    return G_SOURCE_REMOVE;
}

// The panel starts each of its parts as a program of its own: wrapper-2.0 <library> <number> and more.
__attribute__((constructor)) static void begin(void) {
    char *command = NULL;
    gsize length = 0;
    if (!strcmp(program_invocation_short_name, "xfce4-panel")) {
        program = PANEL;
        return;
    }
    unsetenv("LD_PRELOAD");
    if (strcmp(program_invocation_short_name, "wrapper-2.0") || !g_file_get_contents("/proc/self/cmdline", &command, &length, NULL)) return;
    const char *library = command + strlen(command) + 1;
    if (library < command + length && g_str_has_suffix(library, "/libwhiskermenu.so")) program = SEARCH;
    else if (library < command + length && g_str_has_suffix(library, "/libdocklike.so")) {
        program = DOCK;
        dock_number = g_strdup(library + strlen(library) + 1);
        g_timeout_add(1000, follow_dock, NULL);
    }
    g_free(command);
}
