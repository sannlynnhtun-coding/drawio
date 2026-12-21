use gpui_kit::{App, Application, Window, WindowDecorations, WindowingModes};
use gtk::prelude::*;
use wry::raw_window_handle::{
    HandleError, HasWindowHandle, RawWindowHandle, WindowHandle, XlibWindowHandle,
};
use wry::{WebView, WebViewExtUnix};

pub fn application() -> Application {
    // Both GPUI and the embedded GTK view must use the same X11 server.
    unsafe { std::env::set_var("GDK_BACKEND", "x11") };
    gtk::init().expect("Drawio requires an X11 or XWayland desktop and GTK 3");
    gpui_kit::platform::linux(WindowingModes::X11)
}

pub fn pump_events(cx: &App) {
    cx.spawn(async move |cx| {
        loop {
            for _ in 0..100 {
                if !gtk::events_pending() {
                    break;
                }
                gtk::main_iteration_do(false);
            }
            cx.background_executor()
                .timer(std::time::Duration::from_millis(16))
                .await;
        }
    })
    .detach();
}

pub fn configure_window(web: &WebView, window: &Window) {
    let view = web.webview();
    if let Some(toplevel) = view
        .toplevel()
        .and_then(|widget| widget.downcast::<gtk::Window>().ok())
    {
        toplevel.set_decorated(true);
        let weak_window = toplevel.downgrade();
        view.connect_key_press_event(move |_, event| {
            if event.keyval().name().as_deref() == Some("Escape") {
                if let Some(window) = weak_window.upgrade() {
                    window.unfullscreen();
                }
            }
            gtk::glib::Propagation::Proceed
        });
    }
    // GTK adopts the X11 window, so reapply its frame after GTK has realized it.
    window.request_decorations(WindowDecorations::Server);
}

pub fn resize(web: &WebView, width: i32, height: i32) {
    // GPUI owns native geometry; Wry's set_bounds also moves this top-level window.
    if let Some(toplevel) = web.webview().toplevel() {
        toplevel.size_allocate(&gtk::Allocation::new(0, 0, width, height));
    }
}

pub struct Parent(XlibWindowHandle);

impl HasWindowHandle for Parent {
    fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
        // GPUI owns the X11 window for the lifetime of the WebView.
        Ok(unsafe { WindowHandle::borrow_raw(RawWindowHandle::Xlib(self.0)) })
    }
}

pub fn parent(window: &Window) -> Result<Parent, wry::Error> {
    let handle = HasWindowHandle::window_handle(window)?;
    match handle.as_raw() {
        RawWindowHandle::Xlib(handle) => Ok(Parent(handle)),
        RawWindowHandle::Xcb(handle) => {
            Ok(Parent(XlibWindowHandle::new(handle.window.get().into())))
        }
        _ => Err(wry::Error::UnsupportedWindowHandle),
    }
}
