// Tidies the right-click menu of the desktop and keeps programs from opening when a file is dropped on them.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <gtk/gtk.h>
#include <stdlib.h>
#include <string.h>

static const char *HIDDEN[] = {"Create Launcher...", "Create URL Link...", "Create Document", "Arrange Desktop Icons", NULL};
static const char *ORDER[] = {"Text document", "Word document", "Spreadsheet", "Presentation", NULL};
static gboolean dropping = FALSE;

__attribute__((constructor)) static void only_here(void) { unsetenv("LD_PRELOAD"); }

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
    GtkLabel *label = label_of(item);
    if (label) gtk_label_set_text(label, text);
}

static GtkWidget *item_named(GList *items, const char *text) {
    for (; items; items = items->next) if (!strcmp(text_of(items->data), text)) return items->data;
    return NULL;
}

static void hide_unpacking(GList *items) {
    if (!items || strstr(text_of(items->data), "Xarchiver")) return;
    for (; items; items = items->next) {
        const char *text = text_of(items->data);
        if (!strcmp(text, "Extract Here") || !strcmp(text, "Extract To...") || !strcmp(text, "Open With \"Xarchiver\"")) gtk_widget_hide(items->data);
    }
}

static void tidy(GtkMenuShell *menu) {
    GList *items = gtk_container_get_children(GTK_CONTAINER(menu));
    GtkWidget *documents = item_named(items, "Create Document"), *folder = item_named(items, "Create Folder...");
    if (documents && folder) {
        for (int i = 0; HIDDEN[i]; i++) {
            GtkWidget *item = item_named(items, HIDDEN[i]);
            if (item) gtk_widget_hide(item);
        }
        rename_item(folder, "New folder");
        GtkWidget *open = item_named(items, "Open in New Window"), *settings = item_named(items, "Desktop Settings...");
        if (open) rename_item(open, "Show in Files");
        if (settings) rename_item(settings, "Change background");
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
    } else hide_unpacking(items);
    g_list_free(items);
    GList *now = gtk_container_get_children(GTK_CONTAINER(menu));
    GtkWidget *last = NULL;
    for (GList *item = now; item; item = item->next) {
        if (!gtk_widget_get_visible(item->data)) continue;
        gboolean separator = GTK_IS_SEPARATOR_MENU_ITEM(item->data);
        if (separator && (!last || GTK_IS_SEPARATOR_MENU_ITEM(last))) gtk_widget_hide(item->data);
        else last = item->data;
    }
    if (last && GTK_IS_SEPARATOR_MENU_ITEM(last)) gtk_widget_hide(last);
    g_list_free(now);
}

gboolean xfce_gtk_menu_popup_until_mapped(GtkMenu *menu, GtkWidget *shell, GtkWidget *item, GtkMenuPositionFunc place, gpointer data, guint button, guint32 time) {
    static gboolean (*real)(GtkMenu *, GtkWidget *, GtkWidget *, GtkMenuPositionFunc, gpointer, guint, guint32);
    if (!real) real = dlsym(RTLD_NEXT, "xfce_gtk_menu_popup_until_mapped");
    tidy(GTK_MENU_SHELL(menu));
    return real(menu, shell, item, place, data, button, time);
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
