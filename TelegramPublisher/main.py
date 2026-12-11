import asyncio
import calendar
import os
import queue
import re
import threading
import webbrowser
from datetime import datetime, time, timedelta
from pathlib import Path
from tkinter import Menu, filedialog, messagebox

import customtkinter as ctk
from PIL import Image, ImageOps
from telethon import errors

from publisher import DATA, Publisher, acquire_lock, describe, read_json, save_json, valid_credentials
from retries import RetryStore, retry_groups
from scheduler import Scheduler, START_WINDOW, STATUS, TIME_FORMAT
from templates import ROOT, delete_template, list_templates, load_template, save_template, template_key


SETTINGS = DATA / "settings.json"
ALL_GROUPS = "Все группы"
WINDOW_BG = "#202224"
PANEL_BG = "#282A2C"
FIELD_BG = "#232527"
BORDER = "#494C50"
SECONDARY = "#35383B"
SECONDARY_HOVER = "#42464A"
PUBLISH_GREEN = "#237C39"
PUBLISH_HOVER = "#2A8742"
MUTED_TEXT = "#AFB2B6"
JOURNAL_COLORS = {"error": "#FF8B85", "success": "#83D996", "progress": "#F5F5F5"}


def journal_tag(message):
    text = message.casefold()
    event = text.rpartition(" · ")[2]
    if event.startswith(("загрузка фото", "фото загружены")):
        return "progress"

    if event == "опубликовано":
        return "success"

    summary = re.search(r"^(?:очередь завершена|очередь остановлена|остановлено пользователем)"
                        r" · отправлено \d+ · пропущено \d+ · ошибок (\d+) · ", text)
    if summary:
        if int(summary[1]):
            return "error"
        return "success" if text.startswith("очередь завершена") else "progress"

    error_prefixes = (
        "ошибка", "не удалось", "неверный", "сбой связи", "тайм-аут", "код истёк",
        "telegram отклонил", "telegram ограничил", "нужен личный аккаунт",
        "фото больше", "не удалось открыть фото", "сессия относится к другому номеру",
        "доставка не подтверждена", "очередь остановлена", "неподходящий размер", "фото не найдено",
        "пропуск: telegram отклонил", "пропуск: ограничены права",
    )
    if text.startswith(error_prefixes) or event.startswith(error_prefixes):
        return "error"
    if text.startswith((
            "вход в telegram выполнен", "сеанс tg publisher завершён", "загружено групп:",
            "сохранён шаблон", "загружен шаблон", "черновик и выбор групп сохранены")):
        return "success"
    return "progress"


WEEKDAYS = ("Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье")
WEEKDAYS_SHORT = ("Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс")
MONTHS = ("Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
          "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь")
MONTHS_GENITIVE = ("января", "февраля", "марта", "апреля", "мая", "июня",
                   "июля", "августа", "сентября", "октября", "ноября", "декабря")


def scheduled_value(day, clock, now):
    clock = clock.strip()
    if not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", clock):
        raise ValueError("Введи время в формате ЧЧ:ММ, например 09:10.")
    due = datetime.combine(day, time.fromisoformat(clock))
    if due <= now:
        raise ValueError("Выбери время позже текущего.")
    return due


def time_options(day, now):
    start = (now.replace(second=0, microsecond=0) + timedelta(minutes=1))
    if day < start.date():
        return []
    minimum = start.hour * 60 + start.minute if day == start.date() else 0
    return [f"{minute // 60:02d}:{minute % 60:02d}"
            for minute in sorted({minimum, *range(0, 1440, 30)}) if minute >= minimum]


def schedule_caption(due):
    return (f"{WEEKDAYS[due.weekday()]}, {due.day} {MONTHS_GENITIVE[due.month - 1]} "
            f"{due.year} в {due:%H:%M}")


class DateTimePicker(ctk.CTkFrame):
    def __init__(self, parent, initial, font, modal):
        super().__init__(parent, fg_color="transparent")
        self.day = initial.date()
        self.font = font
        self.modal = modal
        self.submit_button = None
        self.enabled = True
        self.time_menu_key = None
        self.calendar_window = None
        self.timer = None
        self.grid_columnconfigure(0, weight=1)
        ctk.CTkLabel(self, text="Дата", font=font, anchor="w").grid(
            row=0, column=0, padx=(6, 3), sticky="ew")
        ctk.CTkLabel(self, text="Время", font=font, anchor="w").grid(
            row=0, column=1, padx=(3, 6), sticky="ew")
        self.date_button = ctk.CTkButton(
            self, height=33, width=200, font=font, anchor="w", fg_color=FIELD_BG,
            hover_color=SECONDARY_HOVER, border_width=1, border_color=BORDER,
            command=self.show_calendar)
        self.date_button.grid(row=1, column=0, padx=(6, 3), sticky="ew")
        self.clock = ctk.StringVar(master=self, value=initial.strftime("%H:%M"))
        self.time_field = ctk.CTkComboBox(
            self, variable=self.clock, values=[], width=105, height=33, font=font,
            fg_color=FIELD_BG, border_width=1, border_color=BORDER, button_color=SECONDARY,
            button_hover_color=SECONDARY_HOVER, dropdown_fg_color=PANEL_BG)
        self.time_field.grid(row=1, column=1, padx=(3, 6), sticky="ew")
        self.time_field.bind("<Return>", self.submit)
        self.time_field.bind("<KP_Enter>", self.submit)
        self.note = ctk.CTkLabel(self, text="", anchor="w", font=font, text_color=MUTED_TEXT)
        self.note.grid(row=2, column=0, columnspan=2, padx=6, pady=(3, 0), sticky="ew")
        self.clock_trace = self.clock.trace_add("write", self.refresh)
        self.update_date_label()
        self.tick()

    def update_date_label(self):
        day = self.day
        self.date_button.configure(text=(
            f"{WEEKDAYS_SHORT[day.weekday()]}, {day.day} {MONTHS_GENITIVE[day.month - 1]} {day.year}  ▾"))

    def value(self):
        return scheduled_value(self.day, self.clock.get(), datetime.now())

    def submit(self, _event=None):
        if self.submit_button is not None:
            self.refresh()
            self.submit_button.invoke()

    def set_submit(self, button):
        self.submit_button = button
        self.refresh()

    def set_enabled(self, enabled):
        self.enabled = enabled
        self.refresh()

    def refresh(self, *_):
        now = datetime.now()
        key = self.day, now.replace(second=0, microsecond=0)
        if key != self.time_menu_key:
            self.time_menu_key = key
            self.time_field.configure(values=time_options(self.day, now))
        try:
            due = scheduled_value(self.day, self.clock.get(), now)
        except ValueError as error:
            message, color, valid = str(error), JOURNAL_COLORS["error"], False
        else:
            message, color, valid = f"{schedule_caption(due)} · по времени ПК", MUTED_TEXT, True
        self.note.configure(text=message, text_color=color)
        if self.submit_button is not None:
            self.submit_button.configure(state="normal" if self.enabled and valid else "disabled")

    def tick(self):
        self.refresh()
        self.timer = self.after(1000, self.tick)

    def destroy(self):
        if self.timer is not None:
            self.after_cancel(self.timer)
        self.clock.trace_remove("write", self.clock_trace)
        super().destroy()

    def show_calendar(self):
        owner = self.winfo_toplevel()
        popup = ctk.CTkToplevel(owner, fg_color=PANEL_BG)
        popup.withdraw()
        popup.overrideredirect(True)
        popup.transient(owner)
        grid = ctk.CTkFrame(popup, fg_color=PANEL_BG, border_width=1, border_color=BORDER)
        grid.pack(padx=1, pady=1)
        first_day = (datetime.now().replace(second=0, microsecond=0) + timedelta(minutes=1)).date()
        earliest_month = first_day.replace(day=1)
        month = max(self.day.replace(day=1), earliest_month)

        def choose(selected):
            if not time_options(selected, datetime.now()):
                render()
                return
            self.day = selected
            self.update_date_label()
            self.refresh()
            popup.destroy()

        def shift(step):
            nonlocal month
            neighbor = month.month + step - 1
            month = month.replace(year=month.year + neighbor // 12, month=neighbor % 12 + 1)
            render()

        def render():
            for widget in grid.winfo_children():
                widget.destroy()
            for column, step, label, enabled in (
                (0, -1, "‹", month > earliest_month),
                (6, 1, "›", (month.year, month.month) < (9999, 12)),
            ):
                ctk.CTkButton(grid, text=label, width=35, height=30, font=self.font,
                              fg_color=SECONDARY, hover_color=SECONDARY_HOVER,
                              state="normal" if enabled else "disabled",
                              command=lambda offset=step: shift(offset)).grid(
                    row=0, column=column, padx=3, pady=(6, 2))
            ctk.CTkLabel(grid, text=f"{MONTHS[month.month - 1]} {month.year}",
                         font=self.font).grid(row=0, column=1, columnspan=5)
            for column, label in enumerate(WEEKDAYS_SHORT):
                ctk.CTkLabel(grid, text=label, font=self.font, text_color=MUTED_TEXT,
                             width=35, height=25).grid(row=1, column=column)
            offset, days = calendar.monthrange(month.year, month.month)
            for index in range(42):
                number = index - offset + 1
                row, column = divmod(index, 7)
                if 1 <= number <= days:
                    selected = month.replace(day=number)
                    active = selected == self.day
                    ctk.CTkButton(
                        grid, text=str(number), width=35, height=30, font=self.font,
                        fg_color=PUBLISH_GREEN if active else "transparent",
                        hover_color=PUBLISH_HOVER if active else SECONDARY_HOVER,
                        state="disabled" if selected < first_day else "normal",
                        text_color_disabled="#777B80", command=lambda day=selected: choose(day),
                    ).grid(row=row + 2, column=column, padx=3, pady=1)
                else:
                    ctk.CTkLabel(grid, text="", width=35, height=30).grid(
                        row=row + 2, column=column, padx=3, pady=1)

        def outside(event):
            x, y = popup.winfo_rootx(), popup.winfo_rooty()
            if not (x <= event.x_root < x + popup.winfo_width()
                    and y <= event.y_root < y + popup.winfo_height()):
                popup.destroy()

        render()
        popup.update_idletasks()
        x, y = self.date_button.winfo_rootx(), self.date_button.winfo_rooty()
        height = popup.winfo_reqheight()
        bottom = owner.winfo_vrooty() + owner.winfo_vrootheight()
        below = y + self.date_button.winfo_height() + 2
        popup.geometry(f"+{x}+{below if below + height <= bottom else max(0, y - height - 2)}")
        popup.bind("<Escape>", lambda _: popup.destroy())
        popup.bind("<Button-1>", outside, add="+")
        self.calendar_window = popup
        try:
            popup.deiconify()
            self.modal(popup)
        finally:
            self.calendar_window = None

class App(ctk.CTk):
    def __init__(self):
        super().__init__()
        self.title("TG Publisher")
        if os.name == "nt":
            self.iconbitmap(default=str(Path(__file__).with_name("app.ico")))
        self.configure(fg_color=WINDOW_BG)
        font_family = "Segoe UI" if os.name == "nt" else "DejaVu Sans"
        self.ui_font = ctk.CTkFont(family=font_family, size=14)
        self.heading_font = ctk.CTkFont(family=font_family, size=19, weight="bold")
        self.action_font = ctk.CTkFont(family=font_family, size=14, weight="bold")
        self.log_font = ctk.CTkFont(family="Consolas" if os.name == "nt" else "DejaVu Sans Mono", size=13)
        self.geometry("1080x720")
        self.minsize(850, 620)
        self.grid_columnconfigure(0, weight=11, uniform="main")
        self.grid_columnconfigure(1, weight=9, uniform="main")
        self.grid_rowconfigure(1, weight=1)
        self.settings = read_json(SETTINGS, {})
        self.account_id = None
        self.account_name = ""
        self.groups = []
        self.group_status = None
        self.folder_choices = {ALL_GROUPS: None}
        self.shown_groups = 0
        self.selected = set()
        self.photos = list(self.settings.get("photos", []))
        self.photo_names = list(self.settings.get("photo_names", []))
        self.photo_folders = list(self.settings.get("photo_folders", []))
        self.template_files = {}
        self.stop = threading.Event()
        self.events = queue.Queue()
        self.loop = asyncio.new_event_loop()
        self.publisher = Publisher(lambda message: self.events.put(message))
        threading.Thread(target=self.loop.run_forever, daemon=True).start()
        self.pending = None
        self.publishing = False
        self.closing = False
        self.login_step = None
        self.schedule = None
        self.active_schedule = None
        self.schedule_window = None
        self.log_file = DATA / "publication.log"
        self.paste_menu = Menu(self, tearoff=False, background="#242424", foreground="#f2f2f2")
        self.paste_menu.add_command(label="Вставить     Ctrl+V")
        self.windows_keys = self.tk.call("tk", "windowingsystem") == "win32"

        self.build_account()
        self.build_editor()
        self.build_groups()
        self.build_actions()
        self.build_log()
        try:
            self.schedule = Scheduler()
            self.schedule.recover(datetime.now())
        except (OSError, ValueError, TypeError, KeyError):
            self.schedule = None
            self.record("Не удалось открыть планировщик. Проверь папку data/schedule.")
        self.refresh_templates()
        self.interval.insert(0, str(self.settings.get("interval", 60)))
        self.body.insert("1.0", self.settings.get("body", ""))
        self.show_photos()
        self.update_controls()
        self.protocol("WM_DELETE_WINDOW", self.close)
        self.after(100, self.poll)

    def panel(self, row, column, span=1):
        frame = ctk.CTkFrame(self, corner_radius=8, fg_color=PANEL_BG, border_width=1, border_color=BORDER)
        frame.grid(row=row, column=column, columnspan=span, padx=8, pady=4, sticky="nsew")
        return frame

    def entry(self, frame, row, column, placeholder, value="", secret=False):
        field = ctk.CTkEntry(frame, placeholder_text=placeholder, show="*" if secret else "",
                             fg_color=FIELD_BG, border_color=BORDER, border_width=1, font=self.ui_font)
        field.grid(row=row, column=column, padx=8, pady=6, sticky="ew")
        if value:
            field.insert(0, value)
        self.bind_paste(field)
        return field

    def bind_paste(self, field):
        field.bind("<Control-KeyPress>", self.paste_shortcut)
        field.bind("<Button-3>", self.show_paste_menu)

    def paste_shortcut(self, event):
        is_paste_key = event.keysym.casefold() in {"v", "cyrillic_em"}
        if is_paste_key or (self.windows_keys and event.keycode == ord("V")):
            self.paste_into(event.widget)
            return "break"

    def show_paste_menu(self, event):
        widget = event.widget
        if str(widget.cget("state")) != "normal":
            return
        widget.focus_set()
        self.paste_menu.entryconfigure(0, command=lambda: self.paste_into(widget))
        try:
            self.paste_menu.tk_popup(event.x_root, event.y_root)
        finally:
            self.paste_menu.grab_release()
        return "break"

    @staticmethod
    def paste_into(widget):
        if str(widget.cget("state")) == "normal":
            widget.event_generate("<<Paste>>")

    def button(self, frame, row, column, label, action, span=1, width=100, primary=False):
        button = ctk.CTkButton(
            frame, text=label, command=action, width=width, height=31, corner_radius=6,
            fg_color=PUBLISH_GREEN if primary else SECONDARY,
            hover_color=PUBLISH_HOVER if primary else SECONDARY_HOVER,
            border_width=0 if primary else 1, border_color=BORDER,
            text_color="#FFFFFF", text_color_disabled="#999C9F",
            font=self.action_font if primary else self.ui_font)
        button.grid(row=row, column=column, columnspan=span, padx=6, pady=5, sticky="ew")
        return button

    def heading(self, frame, text, span=1):
        ctk.CTkLabel(frame, text=text, font=self.heading_font).grid(
            row=0, column=0, columnspan=span, padx=12, pady=(7, 2), sticky="w")

    def dropdown(self, frame, values, command=None):
        return ctk.CTkOptionMenu(
            frame, values=values, command=command, height=31, corner_radius=6, font=self.ui_font,
            fg_color=SECONDARY, button_color=SECONDARY, button_hover_color=SECONDARY_HOVER)

    def build_account(self):
        frame = self.panel(0, 0, 2)
        frame.grid_columnconfigure(0, weight=1)
        status = ctk.CTkFrame(frame, fg_color="transparent")
        status.grid(row=0, column=0, padx=12, pady=4, sticky="ew")
        self.account_dot = ctk.CTkLabel(status, text="●", width=16, text_color=MUTED_TEXT, font=self.ui_font)
        self.account_dot.pack(side="left")
        self.account_label = ctk.CTkLabel(status, text="Аккаунт не подключён", anchor="w", font=self.ui_font)
        self.account_label.pack(side="left", padx=(6, 0))
        self.schedule_button = self.button(frame, 0, 1, "Планировщик", self.show_schedule, width=116)
        self.button(frame, 0, 2, "Как начать", self.show_help)
        self.logout_button = self.button(frame, 0, 3, "Выйти из сессии", self.log_out, width=126)

        self.login_fields = ctk.CTkFrame(frame, fg_color="transparent")
        self.login_fields.grid(row=1, column=0, columnspan=4, padx=4, pady=(0, 5), sticky="ew")
        self.login_fields.grid_columnconfigure((0, 1, 2), weight=1)
        self.api_id = self.entry(self.login_fields, 0, 0, "API ID", str(self.settings.get("api_id", "")))
        self.api_hash = self.entry(self.login_fields, 0, 1, "API hash", self.settings.get("api_hash", ""), True)
        self.phone = self.entry(self.login_fields, 0, 2, "Телефон с кодом страны", self.settings.get("phone", ""))
        self.connect_button = self.button(self.login_fields, 0, 3, "Подключиться", self.connect, width=130)
        self.login_input_label = ctk.CTkLabel(self.login_fields, text="", font=self.ui_font)
        self.login_input_label.grid(row=1, column=0, columnspan=2, padx=8, sticky="e")
        self.login_entries = {
            "code": self.entry(self.login_fields, 1, 2, None, secret=True),
            "password": self.entry(self.login_fields, 1, 2, None, secret=True),
        }
        for field in self.login_entries.values():
            field.bind("<Return>", lambda _: self.submit_code())
            field.bind("<KP_Enter>", lambda _: self.submit_code())
        self.code_button = self.button(self.login_fields, 1, 3, "Войти", self.submit_code, width=130)

    def build_editor(self):
        frame = self.panel(1, 0)
        frame.grid_columnconfigure(0, weight=1)
        frame.grid_rowconfigure(4, weight=1)
        self.heading(frame, "Объявление")
        self.editor_menu_button = self.button(frame, 0, 1, "Ещё ▾", self.toggle_editor_actions, width=70)
        self.editor_actions = ctk.CTkFrame(frame, fg_color=FIELD_BG, corner_radius=6)
        self.editor_actions.grid(row=1, column=0, columnspan=2, padx=12, pady=(0, 5), sticky="ew")
        self.editor_actions.grid_columnconfigure((0, 1), weight=1)
        self.button(self.editor_actions, 0, 0, "Папка шаблонов", self.open_templates_folder, width=112)
        self.save_button = self.button(self.editor_actions, 0, 1, "Сохранить черновик", self.save_clicked,
                                       width=145)
        self.button(self.editor_actions, 1, 0, "Убрать фото", self.clear_photos, width=80)
        self.delete_template_button = self.button(
            self.editor_actions, 1, 1, "Удалить шаблон", self.remove_template, width=105)
        self.copy_template_button = self.button(
            self.editor_actions, 2, 1, "Сохранить копию…", self.copy_template, width=125)
        for button in self.editor_actions.grid_slaves():
            button.configure(height=28)
            button.grid_configure(pady=3)
        self.editor_actions.grid_remove()

        tools = ctk.CTkFrame(frame, fg_color="transparent")
        tools.grid(row=2, column=0, columnspan=2, padx=6, sticky="ew")
        tools.grid_columnconfigure(0, weight=1)
        self.template_choice = self.dropdown(tools, ["Выбери шаблон"], self.update_template_controls)
        self.template_choice.configure(width=120, dynamic_resizing=False)
        self.template_choice.grid(row=0, column=0, padx=6, sticky="ew")
        self.load_template_button = self.button(tools, 0, 1, "Загрузить", self.open_template, width=73)
        self.button(tools, 0, 2, "Новый", self.new_template, width=58)
        self.button(tools, 0, 3, "Сохранить", self.store_template, width=76)

        description = ctk.CTkLabel(frame, text="Описание объявления", anchor="w", font=self.ui_font)
        description.grid(row=3, column=0, columnspan=2, padx=12, pady=(3, 0), sticky="ew")
        self.body = ctk.CTkTextbox(frame, wrap="word", fg_color=FIELD_BG, border_width=1,
                                   border_color=BORDER, font=self.ui_font)
        self.bind_paste(self.body)
        self.body.grid(row=4, column=0, columnspan=2, padx=12, pady=(2, 5), sticky="nsew")

        media = ctk.CTkFrame(frame, fg_color="transparent")
        media.grid(row=5, column=0, columnspan=2, padx=6, pady=(0, 5), sticky="ew")
        media.grid_columnconfigure(2, weight=1)
        self.button(media, 0, 0, "Добавить фото", self.choose_photos, width=100)
        self.button(media, 0, 1, "Недавние папки", self.choose_recent_folder, width=113)
        self.photo_preview = self.button(media, 0, 2, "", self.preview_photos, width=140)

    def toggle_editor_actions(self):
        if self.editor_actions.winfo_manager():
            self.editor_actions.grid_remove()
            self.editor_menu_button.configure(text="Ещё ▾")
        else:
            self.editor_actions.grid()
            self.editor_menu_button.configure(text="Ещё ▴")

    def build_groups(self):
        frame = self.panel(1, 1)
        frame.grid_columnconfigure(0, weight=1)
        frame.grid_rowconfigure(3, weight=1)
        self.heading(frame, "Группы")
        self.group_sets_button = self.button(frame, 0, 1, "Наборы", self.show_group_sets, width=91)
        self.folder_choice = self.dropdown(frame, [ALL_GROUPS], command=lambda _: self.render_groups())
        self.folder_choice.grid(row=1, column=0, padx=(12, 6), sticky="ew")
        self.groups_button = self.button(frame, 1, 1, "Обновить", self.load_groups, width=91)
        self.search = ctk.CTkEntry(
            frame, placeholder_text="Поиск по названию", fg_color=FIELD_BG, border_color=BORDER,
            border_width=1, font=self.ui_font)
        self.bind_paste(self.search)
        self.search.grid(row=2, column=0, columnspan=2, padx=12, pady=(3, 6), sticky="ew")
        for event in ("<KeyRelease>", "<<Paste>>", "<<Cut>>", "<<Clear>>"):
            self.search.bind(event, lambda _: self.after_idle(self.render_groups))
        self.group_list = ctk.CTkScrollableFrame(frame, fg_color="transparent")
        self.group_list.grid(row=3, column=0, columnspan=2, padx=8, sticky="nsew")
        self.group_list.grid_columnconfigure(0, weight=1)
        self.group_count = ctk.CTkLabel(frame, text="Выбрано 0 групп", text_color=MUTED_TEXT, font=self.ui_font)
        self.group_count.grid(row=4, column=0, padx=12, sticky="w")
        self.button(frame, 4, 1, "Снять выбор", self.clear_selection, width=91)

    def build_actions(self):
        frame = self.panel(2, 0, 2)
        frame.grid_columnconfigure(2, weight=1)
        ctk.CTkLabel(frame, text="Пауза, сек.", font=self.ui_font).grid(row=0, column=0, padx=(12, 2))
        self.interval = self.entry(frame, 0, 1, "60")
        self.interval.configure(width=72)
        self.repeat_choice = self.repeat_checkbox(frame)
        self.repeat_choice.grid(row=0, column=2, padx=(8, 4), pady=5, sticky="w")
        self.stop_button = self.button(frame, 0, 3, "Остановить", self.request_stop, width=120)
        self.publish_button = self.button(frame, 0, 4, "Опубликовать", self.publish, width=151, primary=True)

    def repeat_checkbox(self, parent):
        return ctk.CTkCheckBox(
            parent, text="Разрешить повторную публикацию", font=self.ui_font,
            fg_color="#575C62", hover_color="#646A71", border_color="#81868B",
            checkbox_width=20, checkbox_height=20)

    def build_log(self):
        frame = self.panel(3, 0, 2)
        frame.grid_columnconfigure(0, weight=1)
        self.heading(frame, "Журнал публикаций")
        self.retry_button = self.button(frame, 0, 1, "Продолжить очередь…", self.show_retry, width=155)
        self.log = ctk.CTkTextbox(frame, height=100, fg_color=FIELD_BG, wrap="word",
                                  state="disabled", font=self.log_font)
        self.log.grid(row=1, column=0, columnspan=2, padx=9, pady=(3, 8), sticky="ew")
        self.log.tag_config("timestamp", foreground=MUTED_TEXT)
        for name, color in JOURNAL_COLORS.items():
            self.log.tag_config(name, foreground=color)
        try:
            if self.log_file.exists():
                with self.log_file.open("rb") as stream:
                    size = stream.seek(0, 2)
                    stream.seek(max(0, size - 16000))
                    if size > 16000:
                        stream.readline()
                    self.append_log(stream.read().decode("utf-8", errors="replace").rstrip())
        except OSError:
            self.append_log("Не удалось прочитать предыдущий журнал.")

    def append_log(self, text):
        self.log.configure(state="normal")
        today = datetime.now().strftime("%d.%m.%Y")
        for line in text.splitlines():
            stamp, separator, message = line.partition("   ")
            if separator and re.fullmatch(r"\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2}", stamp):
                label = stamp[11:] if stamp.startswith(today) else stamp
                self.log.insert("end", label + "   ", ("timestamp",))
            else:
                message = line
            self.log.insert("end", message + "\n", (journal_tag(message),))
        self.log.see("end")
        self.log.configure(state="disabled")

    def record(self, message):
        line = "{}   {}".format(datetime.now().strftime("%d.%m.%Y %H:%M:%S"), message)
        self.append_log(line)
        try:
            with self.log_file.open("a", encoding="utf-8") as stream:
                stream.write(line + "\n")
        except OSError:
            self.append_log("Не удалось сохранить строку журнала.")

    def run(self, operation, done):
        self.pending = (asyncio.run_coroutine_threadsafe(operation, self.loop), done)
        self.update_controls()

    def poll(self):
        while True:
            try:
                message = self.events.get_nowait()
            except queue.Empty:
                break
            self.record(message)

        if self.pending and self.pending[0].done():
            future, done = self.pending
            self.pending = None
            self.publishing = False
            try:
                done(future.result())
            except Exception as error:
                self.record(describe(error))
                if self.active_schedule is not None:
                    self.finish_scheduled(None)
            if self.closing:
                self.loop.call_soon_threadsafe(self.loop.stop)
                self.destroy()
                return
            self.update_controls()
        if not self.closing and self.schedule:
            self.check_schedule()
        self.after(100, self.poll)

    def update_controls(self):
        busy = self.pending is not None
        if self.schedule_window is not None:
            self.update_schedule_controls()
        connected = self.account_id is not None
        controls = (
            (self.connect_button, not busy),
            (self.logout_button, connected and not busy),
            (self.groups_button, connected and not busy),
            (self.group_sets_button, connected and bool(self.groups) and not busy),
            (self.retry_button, connected and not busy and self.group_status is None),
            (self.folder_choice, connected and not busy and len(self.folder_choices) > 1),
            (self.publish_button, connected and bool(self.groups) and not busy),
            (self.schedule_button, self.schedule is not None),
            (self.save_button, not busy),
            (self.repeat_choice, not busy),
            (self.stop_button, self.publishing and not self.stop.is_set()),
            (self.code_button, self.login_step in self.login_entries and not busy),
        )
        for control, enabled in controls:
            control.configure(state="normal" if enabled else "disabled")
        self.account_dot.configure(text_color=JOURNAL_COLORS["success"] if connected else MUTED_TEXT)
        if connected:
            self.login_fields.grid_remove()
        else:
            self.login_fields.grid()
        for control in (self.login_input_label, self.code_button):
            if self.login_step in self.login_entries:
                control.grid()
            else:
                control.grid_remove()
        for step, field in self.login_entries.items():
            if self.login_step == step:
                field.configure(state="disabled" if busy else "normal")
                field.grid()
            else:
                field.grid_remove()
                field.configure(state="disabled")

    def saved_credentials(self):
        api_id = self.api_id.get().strip()
        api_hash = self.api_hash.get().strip()
        phone = re.sub(r"[\s()\-]", "", self.phone.get())
        if valid_credentials(api_id, api_hash, phone):
            return int(api_id), api_hash, phone
        return None

    def resume_saved_account(self):
        if self.pending is not None or self.account_id is not None:
            return
        credentials = self.saved_credentials()
        if credentials and (DATA / ("account-" + credentials[2].lstrip("+") + ".session")).is_file():
            self.begin_login(credentials, request_code=False)

    def connect(self):
        credentials = self.saved_credentials()
        if credentials is None:
            messagebox.showerror("Проверь данные", "Введи API ID, API hash и телефон с плюсом.")
            return
        api_id, api_hash, phone = credentials
        self.settings.update(api_id=api_id, api_hash=api_hash, phone=phone)
        if self.save_draft():
            self.begin_login(credentials, request_code=True)

    def begin_login(self, credentials, request_code):
        for field in self.login_entries.values():
            field.configure(state="normal")
            field.delete(0, "end")
        self.account_id = None
        self.login_step = None
        self.group_status = None
        self.groups = []
        self.selected.clear()
        self.set_chat_folders([])
        self.render_groups()
        status = "Подключение…" if request_code else "Восстановление сохранённой сессии…"
        self.account_label.configure(text=status)
        self.run(self.start_login(credentials, request_code), self.login_result)

    async def start_login(self, credentials, request_code):
        try:
            operation = self.publisher.connect(*credentials, request_code=request_code)
            return await asyncio.wait_for(operation, 40)
        except Exception as error:
            return ("error", describe(error))

    def submit_code(self):
        step = self.login_step
        field = self.login_entries.get(step)
        if self.pending is not None or field is None:
            return
        value = field.get()
        if step == "code":
            value = value.strip()
        if not value:
            prompt = "Введи пароль Telegram." if step == "password" else "Введи код из сообщения Telegram."
            self.account_label.configure(text=prompt)
            field.focus_set()
            return
        status = "Проверяю облачный пароль…" if step == "password" else "Проверяю код…"
        self.account_label.configure(text=status)
        field.delete(0, "end")
        self.run(self.finish_login(step, value), self.login_result)

    async def finish_login(self, step, value):
        try:
            return await asyncio.wait_for(self.publisher.sign_in(step, value), 40)
        except errors.PhoneCodeExpiredError as error:
            return ("login_needed", describe(error))
        except Exception as error:
            return (step, describe(error))

    def login_result(self, result):
        step, info = result
        self.login_step = None
        if step == "error":
            self.account_label.configure(text="Аккаунт не подключён. Подробности в журнале.")
            self.connect_button.configure(text="Подключиться")
            self.record(info)
            return
        if step == "login_needed":
            button = "Получить код" if info else "Подключиться"
            status = info or "Данные сохранены. Нажми «Подключиться» для нового входа."
            self.connect_button.configure(text=button)
            self.account_label.configure(text=status)
            if info:
                self.record(info)
            return
        if step == "ready":
            self.connect_button.configure(text="Подключиться")
            self.code_button.configure(text="Войти")
            self.account_id, self.account_name = info
            self.selected = set(self.settings.get("groups", {}).get(str(self.account_id), []))
            self.account_label.configure(text="Подключён: {}".format(self.account_name))
            self.record("Вход в Telegram выполнен.")
            self.load_groups()
            return
        self.login_step = step
        if step == "code":
            instruction = "Шаг 1. Введи одноразовый код из сообщения Telegram."
            self.login_input_label.configure(text="Одноразовый код Telegram")
            self.code_button.configure(text="Проверить код")
            self.connect_button.configure(text="Получить код")
        else:
            instruction = "Код принят. Шаг 2. Введи облачный пароль и нажми «Войти с паролем»."
            self.login_input_label.configure(text="Облачный пароль Telegram")
            self.code_button.configure(text="Войти с паролем")
            self.connect_button.configure(text="Начать вход заново")
        self.account_label.configure(text=info or instruction)
        if info:
            self.record(info)
        self.update_controls()
        self.login_entries[step].focus_set()

    def log_out(self):
        if self.pending is not None or self.account_id is None:
            return
        if not messagebox.askyesno(
                "Выход из сессии",
                "Завершить сеанс TG Publisher? Для следующего входа понадобится код Telegram.",
                parent=self):
            return
        self.save_draft()
        self.account_label.configure(text="Завершаю сеанс Telegram…")
        self.run(self.revoke_session(), self.logout_result)

    async def revoke_session(self):
        try:
            await asyncio.wait_for(self.publisher.log_out(), 30)
        except Exception as error:
            return describe(error)
        return None

    def logout_result(self, error):
        if error:
            self.account_label.configure(text="Выход не подтверждён. Подробности в журнале.")
            self.record("Не удалось подтвердить завершение сеанса. " + error)
            return
        self.account_id = None
        self.login_step = None
        self.groups = []
        self.selected.clear()
        self.group_status = None
        self.set_chat_folders([])
        self.render_groups()
        self.connect_button.configure(text="Подключиться")
        self.account_label.configure(text="Сеанс Telegram завершён.")
        self.record("Сеанс TG Publisher завершён в Telegram.")

    def load_groups(self):
        self.group_status = "Загружаю группы и папки…"
        self.update_count()
        self.run(self.fetch_groups(), self.finish_loading_groups)

    async def fetch_groups(self):
        try:
            return (await asyncio.wait_for(self.publisher.load_groups(), 90), None)
        except Exception as error:
            return (None, describe(error))

    def finish_loading_groups(self, result):
        snapshot, error = result
        if error:
            self.group_status = "Ошибка загрузки. Нажми «Обновить»."
            self.update_count()
            self.record("Не удалось загрузить группы. " + error)
            return
        groups, folders, warning = snapshot
        self.show_groups(groups, folders)
        if warning:
            self.record("Не удалось загрузить папки Telegram. " + warning)

    def show_groups(self, groups, folders=()):
        self.group_status = None
        self.groups = groups
        self.set_chat_folders(folders)
        self.render_groups()
        self.record("Загружено групп: {}. Папок Telegram: {}.".format(len(groups), len(folders)))

    def set_chat_folders(self, folders):
        current = self.folder_choices.get(self.folder_choice.get())
        current_id = current[0] if current is not None else None
        selected = ALL_GROUPS
        choices = {ALL_GROUPS: None}
        for folder_id, title, members in folders:
            label = title
            suffix = 2
            while label in choices:
                label = "{} ({})".format(title, suffix)
                suffix += 1
            choices[label] = (folder_id, members)
            if folder_id == current_id:
                selected = label
        self.folder_choices = choices
        self.folder_choice.configure(values=list(choices))
        self.folder_choice.set(selected)

    def render_groups(self):
        for child in self.group_list.winfo_children():
            child.destroy()
        query = self.search.get().strip().casefold()
        folder = self.folder_choices.get(self.folder_choice.get())
        shown = 0
        for group_id, title in self.groups:
            if folder is not None and group_id not in folder[1]:
                continue
            if query not in title.casefold():
                continue
            choice = ctk.CTkCheckBox(
                self.group_list, text=title, font=self.ui_font, fg_color="#575C62", hover_color="#646A71",
                border_color="#81868B", checkbox_width=20, checkbox_height=20)
            choice.configure(command=lambda key=group_id, widget=choice: self.toggle_group(key, widget))
            choice.grid(row=shown, column=0, padx=6, pady=5, sticky="w")
            if group_id in self.selected:
                choice.select()
            shown += 1
        self.shown_groups = shown
        self.update_count()

    def toggle_group(self, group_id, widget):
        if widget.get():
            self.selected.add(group_id)
        else:
            self.selected.discard(group_id)
        self.update_count()

    def clear_selection(self):
        self.selected.clear()
        self.render_groups()

    def update_count(self):
        if self.group_status:
            self.group_count.configure(text=self.group_status)
            return
        total_selected = sum(group_id in self.selected for group_id, _ in self.groups)
        self.group_count.configure(text="Выбрано всего {} · показано {}".format(
            total_selected, self.shown_groups))

    def show_group_sets(self):
        if self.account_id is None or self.pending is not None:
            return
        account = str(self.account_id)
        saved = self.settings.get("group_sets", {})
        sets = dict(saved.get(account, {}))
        available = {key for key, _ in self.groups}
        dialog = self.popup("Наборы групп", "575x440")
        dialog.grid_rowconfigure(2, weight=1)
        selected_count = len(available & self.selected)
        ctk.CTkLabel(dialog, text=f"В главном окне выбрано групп: {selected_count}",
                     font=self.ui_font).grid(row=0, column=0, padx=10, pady=6)
        form = ctk.CTkFrame(dialog, fg_color="transparent")
        form.grid(row=1, column=0, padx=10, pady=2, sticky="ew")
        form.grid_columnconfigure(0, weight=1)
        name_field = self.entry(form, 0, 0, "Название набора")
        rows = ctk.CTkScrollableFrame(dialog, fg_color=FIELD_BG, label_text="Сохранённые наборы")
        rows.grid(row=2, column=0, padx=10, pady=6, sticky="nsew")
        rows.grid_columnconfigure(0, weight=1)

        def persist(updated):
            self.settings["group_sets"] = dict(saved, **{account: updated})
            if not self.write_settings():
                self.settings["group_sets"] = dict(saved, **{account: dict(sets)})
                return
            sets.clear()
            sets.update(updated)
            render()

        def add():
            name = name_field.get().strip()
            if not 1 <= len(name) <= 70:
                messagebox.showerror("Название набора", "Введи от 1 до 70 символов.", parent=dialog)
                return
            existing = next((item for item in sets if item.casefold() == name.casefold()), None)
            if existing and not messagebox.askyesno("Сохранить набор", f"Заменить набор «{existing}»?",
                                                   parent=dialog):
                return
            updated = dict(sets)
            if existing:
                del updated[existing]
            updated[name] = sorted(available & self.selected)
            persist(updated)

        def apply(name):
            self.selected = available.intersection(sets[name])
            self.render_groups()
            dialog.destroy()

        def delete(name):
            if messagebox.askyesno("Удалить набор", f"Удалить набор «{name}»?", parent=dialog):
                persist({label: ids for label, ids in sets.items() if label != name})

        def render():
            for child in rows.winfo_children():
                child.destroy()
            if not sets:
                ctk.CTkLabel(rows, text="Сохранённых наборов пока нет.", font=self.ui_font).grid(pady=8)
            for row, name in enumerate(sorted(sets, key=str.casefold)):
                ids = sets[name]
                count = len(available.intersection(ids))
                ctk.CTkLabel(rows, text=f"{name} · доступно {count} из {len(ids)}",
                             wraplength=270, justify="left", font=self.ui_font).grid(
                    row=row, column=0, sticky="w", padx=6)
                button = self.button(rows, row, 1, "Выбрать", lambda item=name: apply(item), width=83)
                if not count:
                    button.configure(state="disabled")
                self.button(rows, row, 2, "Удалить", lambda item=name: delete(item), width=78)

        add_button = self.button(form, 0, 1, "Сохранить выбор", add, width=135)
        if not selected_count:
            add_button.configure(state="disabled")
        self.button(dialog, 3, 0, "Закрыть", dialog.destroy)
        render()
        self.finish_modal(dialog)

    def refresh_templates(self):
        selected = self.template_choice.get()
        self.template_files = list_templates()
        options = list(self.template_files)
        self.template_choice.configure(values=options or ["Выбери шаблон"])
        self.template_choice.set(selected if selected in self.template_files else "Выбери шаблон")
        self.update_template_controls()

    def update_template_controls(self, selected=None):
        state = "normal" if self.template_choice.get() in self.template_files else "disabled"
        self.load_template_button.configure(state=state)
        self.delete_template_button.configure(state=state)
        self.copy_template_button.configure(state=state)

    def new_template(self):
        if (self.body.get("1.0", "end-1c").strip() or self.photos) and not messagebox.askyesno(
                "Новый шаблон", "Очистить текст и фото в редакторе для нового шаблона?", parent=self):
            return
        self.template_choice.set("Выбери шаблон")
        self.update_template_controls()
        self.body.delete("1.0", "end")
        self.clear_photos()
        self.body.focus_set()

    def remove_template(self):
        name = self.template_choice.get()
        self.refresh_templates()
        path = self.template_files.get(name)
        if path is None or not messagebox.askyesno(
                "Удаление шаблона", f"Удалить шаблон «{name}» из списка?", parent=self):
            return
        try:
            delete_template(path)
        except (OSError, ValueError) as error:
            messagebox.showerror("Удаление шаблона", str(error), parent=self)
            return
        self.refresh_templates()
        self.record(f"Удалён шаблон «{name}».")

    def copy_template(self):
        name = self.template_choice.get()
        path = self.template_files.get(name)
        if not path:
            return
        try:
            content = load_template(path)
        except (OSError, ValueError, KeyError, TypeError) as error:
            messagebox.showerror("Копия шаблона", str(error), parent=self)
            return
        self.store_template(content, f"{name[:70]} — копия")

    def store_template(self, content=None, suggested_name=""):
        dialog = ctk.CTkToplevel(self, fg_color=PANEL_BG)
        dialog.title("Сохранение копии" if content else "Сохранение шаблона")
        dialog.resizable(False, False)
        dialog.transient(self)
        self.update_idletasks()
        width, height = 440, 235
        x = max(0, self.winfo_rootx() + (self.winfo_width() - width) // 2)
        y = max(0, self.winfo_rooty() + (self.winfo_height() - height) // 2)
        dialog.geometry(f"{width}x{height}+{x}+{y}")
        dialog.grid_columnconfigure((0, 1), weight=1, uniform="template")
        self.heading(dialog, "Сохранить шаблон", 2)
        source_note = "Скопируем текст и фотографии выбранного шаблона." if content else (
            "Сохраним описание и фото из редактора.")
        ctk.CTkLabel(dialog, text=source_note, font=self.ui_font,
                     text_color=MUTED_TEXT).grid(row=1, column=0, columnspan=2, padx=12, sticky="w")
        ctk.CTkLabel(dialog, text="Название шаблона", font=self.ui_font).grid(
            row=2, column=0, columnspan=2, padx=12, pady=(8, 0), sticky="w")

        name_value = ctk.StringVar(master=dialog, value=suggested_name)
        field = self.entry(dialog, 3, 0, None)
        field.configure(textvariable=name_value)
        field.grid_configure(columnspan=2, padx=12, pady=(2, 3))
        hint = ctk.CTkLabel(dialog, text="", wraplength=410, font=self.ui_font,
                            text_color=JOURNAL_COLORS["error"], justify="left")
        hint.grid(row=4, column=0, columnspan=2, padx=12, sticky="w")
        pending_overwrite = None
        self.refresh_templates()

        def save():
            nonlocal pending_overwrite
            name = name_value.get().strip()
            key = template_key(name)
            exists = any(template_key(item) == key for item in self.template_files)
            if content is not None and exists:
                hint.configure(text="Для копии введи другое название.")
                return
            if pending_overwrite != key and exists:
                pending_overwrite = key
                hint.configure(text="Такое название уже есть. Перезаписать шаблон?")
                save_button.configure(text="Перезаписать")
                return
            try:
                values = content if content is not None else (
                    self.body.get("1.0", "end-1c"), self.photos, self.photo_names)
                save_template(name, *values)
            except (OSError, ValueError, KeyError, TypeError) as error:
                hint.configure(text=str(error))
                return
            self.refresh_templates()
            self.template_choice.set(name)
            self.update_template_controls()
            self.record("Сохранён шаблон «{}».".format(name))
            dialog.destroy()

        def name_changed(*_):
            nonlocal pending_overwrite
            pending_overwrite = None
            hint.configure(text="")
            save_button.configure(text="Сохранить шаблон")

        self.button(dialog, 5, 0, "Отмена", dialog.destroy)
        save_button = self.button(dialog, 5, 1, "Сохранить шаблон", save)
        name_value.trace_add("write", name_changed)
        dialog.bind("<Escape>", lambda _: dialog.destroy())
        dialog.bind("<Return>", lambda _: save())
        dialog.bind("<KP_Enter>", lambda _: save())
        dialog.wait_visibility()
        dialog.grab_set()
        field.focus_set()
        self.wait_window(dialog)

    def open_template(self):
        name = self.template_choice.get()
        self.refresh_templates()
        path = self.template_files.get(name)
        if path is None:
            messagebox.showinfo("Шаблоны", "Выбери сохранённый шаблон в списке.", parent=self)
            return
        try:
            body, photos, names = load_template(path)
        except (OSError, ValueError, KeyError, TypeError) as error:
            messagebox.showerror("Загрузка шаблона", str(error), parent=self)
            return
        if (self.body.get("1.0", "end-1c").strip() or self.photos) and not messagebox.askyesno(
                "Загрузить шаблон", "Заменить текст и фото в редакторе?", parent=self):
            return
        self.body.delete("1.0", "end")
        self.body.insert("1.0", body)
        self.photos = photos
        self.photo_names = names
        self.show_photos()
        self.record("Загружен шаблон «{}».".format(name))

    def open_templates_folder(self):
        try:
            ROOT.mkdir(parents=True, exist_ok=True)
            if os.name == "nt":
                os.startfile(str(ROOT))
            else:
                webbrowser.open(ROOT.as_uri())
        except OSError as error:
            messagebox.showerror("Папка шаблонов", str(error), parent=self)

    def choose_photos(self, folder=None):
        if folder is None:
            folder = next((name for name in self.photo_folders if Path(name).is_dir()), None)
        options = {"initialdir": folder} if folder else {}
        paths = filedialog.askopenfilenames(
            parent=self, title="Выбери фото", filetypes=[("Фото JPEG и PNG", "*.jpg *.jpeg *.png")],
            **options)
        if not paths:
            return
        labels = {path: Path(path).name for path in self.photos}
        labels.update(zip(self.photos, self.photo_names))
        known = {os.path.normcase(os.path.normpath(path)) for path in labels}
        for path in paths:
            normalized = os.path.normcase(os.path.normpath(path))
            if normalized not in known:
                labels[path] = Path(path).name
                known.add(normalized)
        if len(labels) > 10:
            messagebox.showerror("Слишком много фото", "В одном объявлении можно выбрать до 10 фото.")
            return
        self.photos = list(labels)
        self.photo_names = list(labels.values())
        recent = dict.fromkeys([str(Path(path).parent) for path in paths] + self.photo_folders)
        self.photo_folders = list(recent)[:10]
        self.settings["photo_folders"] = self.photo_folders
        self.write_settings()
        self.show_photos()

    def choose_recent_folder(self):
        folders = [name for name in self.photo_folders if Path(name).is_dir()]
        if not folders:
            self.choose_photos()
            return
        dialog = ctk.CTkToplevel(self)
        dialog.title("Недавние папки с фотографиями")
        dialog.geometry("720x330")
        dialog.transient(self)
        frame = ctk.CTkScrollableFrame(dialog)
        frame.pack(expand=True, fill="both", padx=10, pady=10)
        frame.grid_columnconfigure(0, weight=1)

        def select(folder):
            dialog.destroy()
            self.choose_photos(folder)

        for row, folder in enumerate(folders):
            self.button(frame, row, 0, folder, lambda name=folder: select(name))
        dialog.bind("<Escape>", lambda _: dialog.destroy())
        dialog.wait_visibility()
        dialog.grab_set()

    def clear_photos(self):
        self.photos = []
        self.photo_names = []
        self.show_photos()

    def show_photos(self):
        count = len(self.photos)
        self.photo_preview.configure(text=f"Фото ({count}/10)" + (" · просмотр" if count else ""),
                                     state="normal" if count else "disabled")

    def preview_photos(self):
        if not self.photos:
            return
        dialog = self.popup("Фотографии объявления", "660x500")
        dialog.grid_rowconfigure(0, weight=1)
        frame = ctk.CTkFrame(dialog, fg_color="transparent")
        frame.grid(row=0, column=0, sticky="nsew")
        labels = [self.photo_names[i] if i < len(self.photo_names) else Path(path).name
                  for i, path in enumerate(self.photos)]
        items = list(zip(self.photos, labels))

        def changed():
            self.photos = [path for path, _ in items]
            self.photo_names = [name for _, name in items]
            self.show_photos()

        display = self.photo_gallery(frame, items, changed)
        dialog.bind("<Left>", lambda _: display(-1))
        dialog.bind("<Right>", lambda _: display(1))
        self.button(dialog, 1, 0, "Закрыть", dialog.destroy)
        self.finish_modal(dialog)

    def photo_gallery(self, frame, items, changed=None):
        frame.grid_columnconfigure(0, weight=1)
        frame.grid_rowconfigure(1, weight=1)
        caption = ctk.CTkLabel(frame, text="", font=self.ui_font, wraplength=510)
        caption.grid(row=0, column=0, padx=10, pady=3)
        photo = ctk.CTkLabel(frame, text="", fg_color=FIELD_BG, corner_radius=8, font=self.ui_font)
        photo.grid(row=1, column=0, padx=10, pady=4, sticky="nsew")
        nav = ctk.CTkFrame(frame, fg_color="transparent")
        nav.grid(row=2, column=0, padx=10, pady=3)
        index = 0

        def display(step=0):
            nonlocal index
            index = max(0, min(index + step, len(items) - 1))
            if not items:
                caption.configure(text="Фотографий нет")
                photo.configure(image=None, text="")
            else:
                path, name = items[index]
                caption.configure(text=f"{index + 1} из {len(items)} · {name}")
                try:
                    with Image.open(path) as original:
                        original.draft("RGB", (520, 290))
                        picture = ImageOps.exif_transpose(original)
                        picture.thumbnail((520, 290), Image.Resampling.LANCZOS)
                        preview = ctk.CTkImage(light_image=picture.convert("RGBA"), size=picture.size)
                except (OSError, ValueError, Image.DecompressionBombError):
                    photo.configure(image=None, text="Не удалось открыть фотографию.")
                else:
                    photo.configure(image=preview, text="")
            for button, enabled in ((previous, index > 0), (following, index + 1 < len(items))):
                button.configure(state="normal" if enabled else "disabled")
            if changed:
                for button, enabled in ((earlier, index > 0), (later, index + 1 < len(items)), (remove, bool(items))):
                    button.configure(state="normal" if enabled else "disabled")

        def move(step):
            other = index + step
            items[index], items[other] = items[other], items[index]
            changed()
            display(step)

        def delete():
            del items[index]
            changed()
            display()

        previous = self.button(nav, 0, 0, "← Фото", lambda: display(-1), width=82)
        following = self.button(nav, 0, 1, "Фото →", lambda: display(1), width=82)
        if changed:
            tools = ctk.CTkFrame(frame, fg_color="transparent")
            tools.grid(row=3, column=0, padx=10, pady=2)
            earlier = self.button(tools, 0, 0, "На позицию раньше", lambda: move(-1), width=135)
            later = self.button(tools, 0, 1, "На позицию позже", lambda: move(1), width=135)
            remove = self.button(tools, 0, 2, "Убрать фото", delete, width=106)
        display()
        return display

    def popup(self, title, geometry, parent=None):
        parent = parent or self
        dialog = ctk.CTkToplevel(parent, fg_color=PANEL_BG)
        dialog.title(title)
        dialog.geometry(geometry)
        dialog.transient(parent)
        dialog.grid_columnconfigure(0, weight=1)
        dialog.bind("<Escape>", lambda _: dialog.destroy())
        return dialog

    @staticmethod
    def finish_modal(dialog):
        previous = dialog.tk.call("grab", "current", dialog._w)
        dialog.wait_visibility()
        dialog.grab_set()
        dialog.focus_set()
        dialog.wait_window()
        if previous and dialog.tk.call("winfo", "exists", previous):
            dialog.tk.call("grab", "set", previous)

    def show_help(self):
        dialog = ctk.CTkToplevel(self)
        dialog.title("Как начать")
        dialog.geometry("760x640")
        dialog.transient(self)
        dialog.grid_columnconfigure(0, weight=1)
        dialog.grid_rowconfigure(1, weight=1)
        self.button(dialog, 0, 0, "Открыть my.telegram.org", lambda: webbrowser.open("https://my.telegram.org/"))
        instructions = ctk.CTkTextbox(dialog, wrap="word", font=self.ui_font)
        instructions.grid(row=1, column=0, padx=12, pady=8, sticky="nsew")
        instructions.insert("1.0", Path(__file__).with_name("README.txt").read_text(encoding="utf-8"))
        instructions.configure(state="disabled")
        self.button(dialog, 2, 0, "Закрыть", dialog.destroy)
        dialog.bind("<Escape>", lambda _: dialog.destroy())

    def save_draft(self):
        self.settings.update(
            body=self.body.get("1.0", "end-1c"), interval=self.interval.get(),
            photos=self.photos, photo_names=self.photo_names)
        if self.account_id is not None:
            self.settings.setdefault("groups", {})[str(self.account_id)] = sorted(self.selected)
        return self.write_settings()

    def write_settings(self):
        try:
            save_json(SETTINGS, self.settings)
        except OSError:
            messagebox.showerror("Сохранение", "Не удалось записать настройки в папку data.")
            return False
        return True

    def save_clicked(self):
        if self.save_draft():
            self.record("Черновик и выбор групп сохранены.")

    def show_schedule(self):
        if self.schedule_window is not None:
            self.schedule_window.lift()
            return
        if self.schedule is None:
            return
        dialog = self.schedule_window = ctk.CTkToplevel(self)
        dialog.title("Планировщик публикаций")
        dialog.geometry("700x560")
        dialog.minsize(590, 440)
        dialog.transient(self)
        dialog.grid_columnconfigure(0, weight=1)
        dialog.grid_rowconfigure(3, weight=1)
        self.heading(dialog, "Планировщик публикаций")
        ctk.CTkLabel(
            dialog, text="Подготовь объявление и отметь группы в главном окне.\n"
            "Для отправки оставь ПК включённым, приложение открытым и Telegram подключённым.",
            justify="left", anchor="w", wraplength=545, font=self.ui_font,
        ).grid(row=1, column=0, padx=12, pady=(3, 7), sticky="ew")
        form = ctk.CTkFrame(dialog, fg_color=PANEL_BG)
        form.grid(row=2, column=0, padx=12, pady=(0, 8), sticky="ew")
        form.grid_columnconfigure(0, weight=1)
        now = datetime.now() + timedelta(minutes=5)
        self.schedule_when = DateTimePicker(form, now, self.ui_font, self.finish_modal)
        self.schedule_when.grid(row=0, column=0, padx=3, pady=5, sticky="ew")
        self.schedule_add = self.button(form, 0, 1, "Запланировать", self.add_schedule, width=125, primary=True)
        self.schedule_when.set_submit(self.schedule_add)

        self.schedule_list = ctk.CTkScrollableFrame(dialog, fg_color=PANEL_BG, label_text="Задания")
        self.schedule_list.grid(row=3, column=0, padx=12, pady=4, sticky="nsew")
        self.schedule_list.grid_columnconfigure(0, weight=1)
        self.button(dialog, 4, 0, "Закрыть", self.close_schedule)
        dialog.bind("<Escape>", lambda _: self.close_schedule())
        dialog.protocol("WM_DELETE_WINDOW", self.close_schedule)
        self.render_schedule()

    def close_schedule(self):
        window, self.schedule_window = self.schedule_window, None
        window.destroy()

    def render_schedule(self):
        if self.schedule_window is None:
            return
        for widget in self.schedule_list.winfo_children():
            widget.destroy()
        self.schedule_run_buttons = []
        jobs = self.schedule.ordered()
        waiting = [job for job in jobs if job["status"] in ("waiting", "running")]
        past = [job for job in reversed(jobs) if job["status"] not in ("waiting", "running")]
        if not jobs:
            ctk.CTkLabel(self.schedule_list, text="Запланированных публикаций пока нет.",
                         font=self.ui_font, text_color=MUTED_TEXT).grid(padx=8, pady=8, sticky="w")
        for row, job in enumerate(waiting + past):
            line = ctk.CTkFrame(self.schedule_list, fg_color=FIELD_BG)
            line.grid(row=row, column=0, pady=4, sticky="ew")
            line.grid_columnconfigure(0, weight=1)
            time = datetime.fromisoformat(job["due"]).strftime(TIME_FORMAT)
            status = STATUS[job["status"]]
            detail = job["detail"]
            ctk.CTkLabel(line, text=f"{time}  ·  {status}  ·  Групп: {len(job['groups'])}",
                         anchor="w", font=self.action_font).grid(row=0, column=0, padx=8, sticky="ew")
            ctk.CTkLabel(line, text=f"{job['label']}\n{detail}" if detail else job["label"],
                         anchor="w", justify="left", wraplength=390,
                         text_color=MUTED_TEXT, font=self.ui_font).grid(row=1, column=0, padx=8, sticky="ew")
            if job["status"] == "waiting":
                edit = self.button(line, 0, 1, "Изменить", lambda item=job: self.edit_schedule(item))
                self.schedule_run_buttons.append((edit, job["account"]))
                self.button(line, 1, 1, "Отменить", lambda item=job: self.cancel_schedule(item))
            elif job["status"] == "missed":
                button = self.button(line, 0, 1, "Запустить", lambda item=job: self.run_missed(item))
                self.schedule_run_buttons.append((button, job["account"]))
        self.update_schedule_controls()

    def update_schedule_controls(self):
        ready = self.pending is None and self.account_id is not None and self.group_status is None
        self.schedule_when.set_enabled(ready and bool(self.groups))
        for button, account in self.schedule_run_buttons:
            button.configure(state="normal" if ready and account == self.account_id else "disabled")

    def add_schedule(self):
        if self.pending is not None or self.account_id is None or self.group_status is not None:
            return
        dialog = self.schedule_window
        try:
            due = self.schedule_when.value()
        except ValueError as error:
            messagebox.showerror("Время публикации", str(error), parent=dialog)
            return
        details = self.publication_details()
        if details is None:
            return
        groups, body, files, interval = details
        timestamp = due.strftime(TIME_FORMAT)
        repeat = self.confirm(groups, body, files, interval, timestamp=schedule_caption(due), parent=dialog,
                              names=self.photo_names)
        if repeat is None:
            return
        if due <= datetime.now():
            messagebox.showerror("Время публикации", "Выбранное время уже наступило.", parent=dialog)
            return
        try:
            self.schedule.add(due, self.account_id, self.publication_label(body), groups, body, files,
                              interval, repeat, names=self.photo_names)
        except OSError as error:
            self.record("Не удалось сохранить задание. " + describe(error))
            messagebox.showerror("Планировщик", "Проверь папку данных и доступность фотографий.", parent=dialog)
            return
        self.repeat_choice.deselect()
        self.record(f"Публикация запланирована на {timestamp} · групп: {len(groups)}.")
        self.render_schedule()

    def edit_schedule(self, job):
        if (self.pending is not None or self.schedule is None or job["account"] != self.account_id
                or self.group_status is not None):
            return
        job = self.schedule.jobs[job["id"]]
        if job["status"] != "waiting":
            return
        dialog = self.popup("Редактирование задания", "710x625", self.schedule_window)
        dialog.minsize(635, 575)
        dialog.grid_rowconfigure(1, weight=1)
        form = ctk.CTkFrame(dialog, fg_color="transparent")
        form.grid(row=0, column=0, padx=10, pady=5, sticky="ew")
        form.grid_columnconfigure(0, weight=1)
        when = DateTimePicker(form, datetime.fromisoformat(job["due"]), self.ui_font, self.finish_modal)
        when.grid(row=0, column=0, padx=3, pady=2, sticky="ew")
        pause_box = ctk.CTkFrame(form, fg_color="transparent")
        pause_box.grid(row=0, column=1, pady=2, sticky="n")
        ctk.CTkLabel(pause_box, text="Пауза, сек.", font=self.ui_font).grid(row=0, column=0)
        interval = self.entry(pause_box, 1, 0, "60", str(job["interval"]))
        interval.configure(width=80, height=33)
        interval.grid_configure(pady=0)
        tabs = ctk.CTkTabview(dialog, fg_color=PANEL_BG)
        tabs.grid(row=1, column=0, padx=10, pady=3, sticky="nsew")
        editor = tabs.add("Объявление")
        body = ctk.CTkTextbox(editor, wrap="word", fg_color=FIELD_BG, font=self.ui_font)
        body.pack(fill="both", expand=True)
        body.insert("1.0", job["body"])
        self.bind_paste(body)

        media = tabs.add("Фотографии")
        media.grid_columnconfigure(0, weight=1)
        media.grid_rowconfigure(0, weight=1)
        view = ctk.CTkFrame(media, fg_color="transparent")
        view.grid(row=0, column=0, sticky="nsew")
        files = self.schedule.files(job)
        names = job.get("photo_names", ())
        photos = [(path, names[i] if i < len(names) else path.name) for i, path in enumerate(files)]
        redraw = self.photo_gallery(view, photos, lambda: None)

        def add_photos():
            incoming = filedialog.askopenfilenames(
                parent=dialog, title="Добавить фото в задание",
                filetypes=[("Фото JPEG и PNG", "*.jpg *.jpeg *.png")])
            existing = {os.path.normcase(os.path.normpath(str(path))) for path, _ in photos}
            additions = [(Path(path), Path(path).name) for path in incoming
                         if os.path.normcase(os.path.normpath(path)) not in existing]
            if len(photos) + len(additions) > 10:
                messagebox.showerror("Фотографии", "В одном объявлении можно выбрать до 10 фото.", parent=dialog)
                return
            photos.extend(additions)
            redraw()

        self.button(media, 1, 0, "Добавить фото", add_photos, width=105)
        group_tab = tabs.add("Группы")
        rows = ctk.CTkScrollableFrame(group_tab, fg_color=FIELD_BG)
        rows.pack(fill="both", expand=True)
        chosen = dict(job["groups"])
        available = dict(self.groups)
        groups = dict(available)
        for key, title in chosen.items():
            groups.setdefault(key, f"{title} (недоступна)")
        choices = []
        for index, (key, title) in enumerate(groups.items()):
            option = ctk.CTkCheckBox(rows, text=title, font=self.ui_font)
            option.grid(row=index, column=0, padx=8, pady=5, sticky="w")
            if key in chosen:
                option.select()
            choices.append((key, title, option))

        def save():
            try:
                due = when.value()
            except ValueError as error:
                messagebox.showerror("Время публикации", str(error), parent=dialog)
                return
            selection = [(key, available[key] if key in available else chosen[key])
                         for key, _, option in choices if option.get()]
            text = body.get("1.0", "end-1c").strip()
            paths = tuple(path for path, _ in photos)
            pause = self.validate_publication(selection, text, paths, interval.get(), parent=dialog)
            if pause is None:
                return
            names = [name for _, name in photos]
            repeat = self.confirm(selection, text, paths, pause, timestamp=schedule_caption(due),
                                  initial_repeat=job["repeat"], parent=dialog, names=names)
            if repeat is None:
                return
            try:
                self.schedule.edit(job["id"], due, self.publication_label(text), selection,
                                   text, paths, pause, repeat, names=names)
            except (OSError, ValueError) as error:
                messagebox.showerror("Планировщик", str(error), parent=dialog)
                return
            self.record(f"Задание изменено · {due.strftime(TIME_FORMAT)} · групп: {len(selection)}.")
            dialog.destroy()
            self.render_schedule()

        save_button = self.button(dialog, 2, 0, "Проверить и сохранить", save, primary=True)
        when.set_submit(save_button)
        self.button(dialog, 3, 0, "Отмена", dialog.destroy)
        self.finish_modal(dialog)

    @staticmethod
    def publication_label(body):
        return next((line.strip() for line in body.splitlines() if line.strip()), "Объявление с фото")[:90]

    def cancel_schedule(self, job):
        if messagebox.askyesno("Отменить публикацию", "Отменить это запланированное задание?",
                               parent=self.schedule_window):
            current = self.schedule.jobs[job["id"]]
            if current["status"] == "waiting":
                self.change_schedule(current, "cancelled")

    def run_missed(self, job):
        if self.pending is not None or self.account_id != job["account"] or self.group_status is not None:
            return
        repeat = self.confirm(job["groups"], job["body"], self.schedule.files(job), job["interval"],
                              initial_repeat=job["repeat"], parent=self.schedule_window, names=job.get("photo_names", ()))
        if (repeat is not None and self.schedule is not None and self.pending is None
                and self.account_id == job["account"] and self.group_status is None):
            self.start_scheduled(job, repeat)

    def change_schedule(self, job, status, detail=""):
        try:
            updated = self.schedule.finish(job, status, detail)
        except OSError:
            if self.schedule_window is not None:
                self.close_schedule()
            self.schedule = None
            self.record("Не удалось сохранить статус задания. Планировщик приостановлен до перезапуска.")
            self.update_controls()
            return None
        if status != "running":
            status_line = f"Планировщик · {STATUS[status]} · {job['label']}"
            self.record(f"{status_line} · {detail}" if detail else status_line)
        self.render_schedule()
        return updated

    def check_schedule(self):
        grabbed = self.tk.call("grab", "current", self._w)
        if grabbed:
            calendar_window = self.schedule_when.calendar_window if self.schedule_window is not None else None
            if calendar_window is None or str(grabbed) != str(calendar_window):
                return
        now = datetime.now()
        for job in self.schedule.ordered():
            due = datetime.fromisoformat(job["due"])
            if due > now:
                break
            if job["status"] != "waiting":
                continue
            if now - due >= START_WINDOW:
                reason = "Приложение не смогло начать отправку в назначенное время."
            elif self.account_id != job["account"]:
                reason = "Аккаунт задания не подключён."
            elif self.pending is not None or self.group_status is not None:
                reason = "Приложение было занято."
            else:
                self.start_scheduled(job, job["repeat"])
                return
            if self.change_schedule(job, "missed", reason) is None:
                return

    def start_scheduled(self, job, repeat):
        available = {key for key, _ in self.groups}
        targets = [(key, title) for key, title in job["groups"] if key in available]
        missing = [title for key, title in job["groups"] if key not in available]
        for title in missing:
            self.record(f"Планировщик · {title} · пропуск: группа недоступна.")
        if not targets:
            self.change_schedule(job, "failed", "Все выбранные группы недоступны.")
            return
        running = self.change_schedule(job, "running")
        if running is None:
            return
        self.active_schedule = running
        self.record(f"Планировщик · запуск · {job['label']}")
        self.start_publication(targets, job["body"], self.schedule.files(job), job["interval"], repeat,
                               lambda result: self.finish_scheduled(result, len(missing)))

    def finish_scheduled(self, result, missing=0):
        job, self.active_schedule = self.active_schedule, None
        if result is None:
            self.change_schedule(job, "failed", "Проверь журнал публикаций.")
            return
        sent, skipped, failed, stopped = result
        skipped += missing
        if stopped:
            status = "stopped"
        elif failed:
            status = "partial" if sent else "failed"
        else:
            status = "partial" if skipped else "completed"
        self.change_schedule(job, status, f"Отправлено {sent} · пропущено {skipped} · ошибок {failed}")

    def publication_details(self):
        chosen = [(key, title) for key, title in self.groups if key in self.selected]
        body = self.body.get("1.0", "end-1c").strip()
        files = tuple(Path(file) for file in self.photos)
        interval = self.validate_publication(chosen, body, files, self.interval.get())
        if interval is not None:
            return chosen, body, files, interval

    def validate_publication(self, groups, body, files, interval_text, parent=None):
        interval_text = interval_text.strip()
        error = None
        limit = 1024 if files else 4096
        if not groups:
            error = "Отметь хотя бы одну группу."
        elif not re.fullmatch(r"[0-9]{1,5}", interval_text) or not 1 <= int(interval_text) <= 86400:
            error = "Введи паузу от 1 до 86 400 секунд."
        elif not body and not files:
            error = "Добавь текст или фото."
        elif len(body.encode("utf-16-le")) // 2 > limit:
            error = f"Лимит текста для этого объявления — {limit}."
        elif len(files) > 10:
            error = "Выбери до 10 фото."
        if error:
            messagebox.showerror("Проверка публикации", error, parent=parent or self)
            return None
        return int(interval_text)

    def publish(self):
        details = self.publication_details()
        if details is None:
            return
        chosen, body, files, interval = details
        repeat = self.confirm(chosen, body, files, interval, names=self.photo_names)
        if repeat is None or self.pending is not None:
            return
        if not self.save_draft():
            return
        self.repeat_choice.deselect()
        self.start_publication(chosen, body, files, interval, repeat, lambda _: None)

    def show_retry(self):
        if self.pending is not None or self.account_id is None or self.group_status is not None:
            return
        store = RetryStore(self.account_id)
        try:
            batch = store.load()
        except (OSError, ValueError) as error:
            messagebox.showerror("Повтор отправки", describe(error), parent=self)
            return
        if not batch:
            messagebox.showinfo("Продолжение очереди", "Сохранённых групп для продолжения пока нет.", parent=self)
            return
        resume_after = batch.get("resume_after", 0)
        if resume_after > datetime.now().timestamp():
            until = datetime.fromtimestamp(resume_after).strftime("%d.%m.%Y %H:%M:%S")
            messagebox.showinfo("Ограничение Telegram", f"Продолжить можно после {until} по времени ПК.", parent=self)
            return
        dialog = self.popup("Продолжение очереди", "640x490")
        dialog.grid_rowconfigure(2, weight=1)
        text = "Оставшиеся группы"
        ctk.CTkLabel(dialog, text=text, font=self.heading_font).grid(row=0, column=0, padx=10, pady=8)
        ctk.CTkLabel(
            dialog, text="Группы, до которых очередь ещё не дошла, уже отмечены. "
            "Если доставка не подтверждена, проверь группу в Telegram перед повтором.",
            justify="left", wraplength=570, font=self.ui_font).grid(row=1, column=0, padx=10, pady=6)
        rows = ctk.CTkScrollableFrame(dialog, fg_color=FIELD_BG)
        rows.grid(row=2, column=0, padx=10, pady=4, sticky="nsew")
        rows.grid_columnconfigure(0, weight=1)
        available = dict(self.groups)
        choices = []
        for row, (key, name, status) in enumerate(batch["groups"]):
            reason = {"uncertain": "Доставка не подтверждена", "failed": "Ошибка отправки",
                      "pending": "Ожидает отправки"}[status]
            if key not in available:
                reason = "Группа недоступна"
            option = ctk.CTkCheckBox(rows, text=f"{available.get(key, name)} · {reason}", font=self.ui_font)
            option.grid(row=row, column=0, padx=10, pady=6, sticky="w")
            if key not in available:
                option.configure(state="disabled")
            elif status in ("failed", "pending"):
                option.select()
            choices.append((key, name, status, option))
        result = []

        def review():
            groups = [(key, available[key]) for key, _, _, option in choices if option.get() and key in available]
            if not groups:
                messagebox.showinfo("Повтор отправки", "Выбери хотя бы одну доступную группу.", parent=dialog)
                return
            verified = {key for key, _, status, option in choices if option.get() and status == "uncertain"}
            if verified and not messagebox.askyesno(
                    "Проверка доставки", "Ты проверил выбранные группы и объявления там нет?", parent=dialog):
                return
            if batch.get("check_limit") and not messagebox.askyesno(
                    "Ограничение Telegram", "Telegram остановил отправку без указания срока. "
                    "Ты проверил, что ограничение снято?", parent=dialog):
                return
            files = store.files(batch)
            if self.confirm(groups, batch["body"], files, batch["interval"],
                            parent=dialog, names=batch.get("photo_names", ()), retry=True) is not None:
                result.append((groups, files, verified))
                dialog.destroy()

        self.button(dialog, 3, 0, "Предпросмотр и отправка", review, primary=True)
        self.button(dialog, 4, 0, "Закрыть", dialog.destroy)
        account = self.account_id
        self.finish_modal(dialog)
        if result and account == self.account_id and self.pending is None:
            groups, files, verified = result[0]
            self.start_publication(groups, batch["body"], files, batch["interval"], False,
                                   lambda _: None, retry_batch=batch, verified=verified)

    async def publish_with_retry(self, account, groups, body, files, interval, repeat, retry_batch, verified):
        store = RetryStore(account)
        if retry_batch is None:
            try:
                revision, names = await asyncio.to_thread(store.stage, files)
            except (OSError, ValueError):
                self.publisher.log("Не удалось сделать копию объявления для журнала повторной отправки.")
                return await self.publisher.publish([key for key, _ in groups], body, files, interval,
                                                    self.stop, repeat)
            batch = dict(revision=revision, photos=names, body=body, interval=interval,
                         photo_names=[Path(path).name for path in files])
            files = store.files(batch)
        else:
            batch = dict(retry_batch)
        outcomes = {}
        keep = retry_batch is not None
        batch.pop("resume_after", None)
        batch.pop("check_limit", None)

        def on_limit(error):
            seconds = getattr(error, "seconds", 0)
            if seconds > 0:
                batch["resume_after"] = datetime.now().timestamp() + seconds
            else:
                batch["check_limit"] = True

        try:
            return await self.publisher.publish([key for key, _ in groups], body, files, interval, self.stop,
                                                repeat, outcomes=outcomes, verified=verified, on_limit=on_limit)
        finally:
            batch["groups"] = retry_groups(groups, outcomes, batch.get("groups", []))
            try:
                if batch["groups"] or retry_batch is not None:
                    store.save(batch if batch["groups"] else None)
                    keep = bool(batch["groups"])
            except (OSError, ValueError):
                self.publisher.log("Не удалось обновить журнал повторной отправки.")
            if not keep:
                store.discard(batch["revision"])

    def start_publication(self, groups, body, files, interval, repeat, done, retry_batch=None, verified=()):
        self.stop.clear()
        self.publishing = True
        self.run(self.publish_with_retry(self.account_id, groups, body, files, interval, repeat,
                                         retry_batch, verified), done)

    def confirm(self, groups, body, files, interval, timestamp=None, initial_repeat=None,
                parent=None, names=(), retry=False):
        dialog = self.popup("Предпросмотр публикации", "690x595", parent)
        dialog.minsize(610, 520)
        dialog.grid_rowconfigure(1, weight=1)
        note = f"От имени {self.account_name} · Групп: {len(groups)} · Пауза: {interval} сек."
        if timestamp:
            note += f"\n{timestamp} · по времени ПК"
        ctk.CTkLabel(dialog, text=note, wraplength=575, font=self.ui_font).grid(row=0, column=0, padx=10, pady=8)
        tabs = ctk.CTkTabview(dialog, fg_color=PANEL_BG)
        tabs.grid(row=1, column=0, padx=10, pady=4, sticky="nsew")
        def read_only(tab, value):
            frame = tabs.add(tab)
            field = ctk.CTkTextbox(frame, wrap="word", font=self.ui_font, fg_color=FIELD_BG)
            field.pack(fill="both", expand=True)
            field.insert("1.0", value)
            field.configure(state="disabled")

        read_only("Объявление", body or "Публикация содержит только фотографии.")
        photo_frame = tabs.add(f"Фото ({len(files)})")
        photos = [(path, names[i] if i < len(names) else Path(path).name) for i, path in enumerate(files)]
        self.photo_gallery(photo_frame, photos)
        read_only(f"Группы ({len(groups)})", "\n".join("• " + title for _, title in groups))
        if not retry:
            repeat = self.repeat_checkbox(dialog)
            checked = self.repeat_choice.get() if initial_repeat is None else initial_repeat
            if checked:
                repeat.select()
            repeat.grid(row=2, column=0, padx=14, pady=6, sticky="w")
        result = []

        def accept():
            result.append(False if retry else bool(repeat.get()))
            dialog.destroy()

        action = "Подтвердить расписание" if timestamp else "Подтвердить отправку от моего имени"
        self.button(dialog, 3, 0, action, accept, primary=True)
        self.button(dialog, 4, 0, "Отмена", dialog.destroy)
        self.finish_modal(dialog)
        return result[0] if result else None

    def request_stop(self):
        self.stop.set()
        self.update_controls()
        self.record("Остановка запрошена. Текущий запрос должен завершиться.")

    def close(self):
        if self.pending is not None:
            if self.publishing and not self.stop.is_set():
                self.request_stop()
            return
        if not self.save_draft():
            if not messagebox.askyesno("Выход", "Выйти без сохранения черновика?"):
                return
        self.closing = True
        self.run(self.disconnect(), lambda _: None)

    async def disconnect(self):
        if self.publisher.client:
            await asyncio.wait_for(self.publisher.client.disconnect(), 5)


def main():
    DATA.mkdir(parents=True, exist_ok=True)
    try:
        lock = acquire_lock()
    except OSError:
        temp = ctk.CTk()
        temp.withdraw()
        messagebox.showerror("TG Publisher", "Приложение уже открыто или папка data недоступна.")
        temp.destroy()
        return
    ctk.set_appearance_mode("dark")
    try:
        first_run = not SETTINGS.exists()
        app = App()
        if first_run:
            app.after(250, app.show_help)
        else:
            app.after(250, app.resume_saved_account)
        app.mainloop()
    finally:
        lock.close()


if __name__ == "__main__":
    main()
