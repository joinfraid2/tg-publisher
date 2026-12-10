package io.tgpub.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.BitmapFactory;
import android.content.res.ColorStateList;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.chaquo.python.PyObject;
import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

public class MainActivity extends Activity {
    private static final int PICK_PHOTOS = 10;
    private static final int PHOTO_LIMIT = 10;
    private static final long MAX_PHOTO_BYTES = 10L * 1024 * 1024;
    private static final int BACKGROUND = 0xFF171C1E;
    private static final int PANEL = 0xFF22292C;
    private static final int FIELD = 0xFF171F21;
    private static final int BORDER = 0xFF344145;
    private static final int GREEN = 0xFF86D8A0;
    private static final int TEXT = 0xFFF2F6F3;
    private static final int MUTED = 0xFFAAB9B9;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean stop = new AtomicBoolean();
    private final Map<String, String> groups = new LinkedHashMap<>();
    private final Set<String> selected = new LinkedHashSet<>();
    private final List<Folder> folders = new ArrayList<>();
    private final List<File> photos = new ArrayList<>();

    private SharedPreferences preferences;
    private File photoDirectory;
    private PyObject backend;
    private String loginStep = "";
    private boolean connected;
    private boolean busy;
    private boolean publishing;
    private boolean closing;
    private int folderIndex;

    private LinearLayout root;
    private LinearLayout credentials;
    private TextView status, groupCount, photoCount, logSummary;
    private LinearLayout thumbnails;
    private HorizontalScrollView photoStrip;
    private final StringBuilder journal = new StringBuilder();
    private EditText apiId, apiHash, phone, code, password, description, interval;
    private Button connect, verify, logout, refresh, folderButton, groupsButton;
    private Button photoPicker, photoClear, publish, stopButton, openPreset, savePreset;

    private static final class Folder {
        final String title;
        final Set<String> ids;

        Folder(String title, Set<String> ids) {
            this.title = title;
            this.ids = ids;
        }
    }

    public static final class LogSink {
        private final MainActivity activity;

        LogSink(MainActivity activity) {
            this.activity = activity;
        }

        public void onMessage(String message) {
            activity.runOnUiThread(() -> {
                if (!activity.closing) activity.record(message);
            });
        }
    }

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        preferences = getSharedPreferences("publisher", MODE_PRIVATE);
        photoDirectory = new File(getCacheDir(), "tgp-photos-" + UUID.randomUUID());
        buildUi();
        updateUi();
        String id = apiId.getText().toString();
        String hash = apiHash.getText().toString();
        String number = phone.getText().toString();
        if (validCredentials(id, hash, number)) connect(id, hash, number, false);
    }

    private void buildUi() {
        LinearLayout screen = column();
        screen.setBackgroundColor(BACKGROUND);
        setContentView(screen);

        LinearLayout titleBar = row();
        titleBar.setPadding(dp(16), dp(8), dp(12), dp(8));
        screen.addView(titleBar);
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.app_icon);
        titleBar.addView(icon, new LinearLayout.LayoutParams(dp(34), dp(34)));
        TextView title = text("TG Publisher", 21, TEXT);
        title.setTypeface(null, Typeface.BOLD);
        LinearLayout.LayoutParams titleSize = new LinearLayout.LayoutParams(0, -2, 1);
        titleSize.leftMargin = dp(7);
        titleBar.addView(title, titleSize);
        titleBar.addView(button("Справка", this::help));

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        screen.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        root = column();
        root.setPadding(dp(14), 0, dp(14), dp(6));
        scroll.addView(root);

        LinearLayout account = section("Аккаунт");
        status = text("Аккаунт не подключён", 14, MUTED);
        account.addView(status);
        credentials = column();
        account.addView(credentials);
        apiId = field(credentials, "API ID", InputType.TYPE_CLASS_NUMBER);
        apiHash = field(credentials, "API hash", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        phone = field(credentials, "Телефон с кодом страны", InputType.TYPE_CLASS_PHONE);
        apiHash.setSaveEnabled(false);
        apiId.setText(preferences.getString("api_id", ""));
        apiHash.setText(preferences.getString("api_hash", ""));
        phone.setText(preferences.getString("phone", ""));
        connect = button("Подключиться", this::connectManually);
        addSpaced(credentials, connect);
        code = field(credentials, "Одноразовый код Telegram", InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        password = field(credentials, "Облачный пароль Telegram", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        code.setSaveEnabled(false);
        password.setSaveEnabled(false);
        verify = button("Продолжить", this::submitSecret);
        addSpaced(credentials, verify);
        logout = button("Выйти из сессии", this::askLogout);
        addSpaced(account, logout);

        LinearLayout ad = section("Объявление");
        openPreset = button("Шаблоны", this::chooseTemplate);
        savePreset = button("Сохранить шаблон", this::nameTemplate);
        buttons(ad, openPreset, savePreset);
        description = field(ad, "Описание объявления", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        description.setMinLines(4);
        description.setGravity(android.view.Gravity.TOP);
        description.setText(preferences.getString("draft", ""));

        LinearLayout media = row();
        photoCount = text("Фото: 0 из 10", 14, MUTED);
        media.addView(photoCount, new LinearLayout.LayoutParams(0, -2, 1));
        photoClear = button("Убрать фото", () -> {
            clearPhotos();
            renderPhotos();
            updateUi();
        });
        media.addView(photoClear);
        addSpaced(ad, media);
        photoStrip = new HorizontalScrollView(this);
        photoStrip.setHorizontalScrollBarEnabled(false);
        thumbnails = row();
        photoStrip.addView(thumbnails);
        ad.addView(photoStrip);
        photoPicker = button("Добавить фото", this::choosePhotos);
        addSpaced(ad, photoPicker);
        renderPhotos();

        LinearLayout recipients = section("Куда отправить");
        groupCount = text("Выбрано: 0", 14, MUTED);
        recipients.addView(groupCount);
        folderButton = button("Все группы", this::chooseFolder);
        groupsButton = button("Выбрать группы", this::chooseGroups);
        buttons(recipients, folderButton, groupsButton);
        refresh = button("Обновить группы", this::loadGroups);
        addSpaced(recipients, refresh);

        LinearLayout delivery = section("Отправка");
        delivery.addView(text("Пауза между группами, сек.", 14, MUTED));
        interval = field(delivery, "60", InputType.TYPE_CLASS_NUMBER);
        interval.setText(preferences.getString("interval", "60"));
        logSummary = text("Публикаций пока нет", 14, MUTED);
        logSummary.setMaxLines(2);
        logSummary.setEllipsize(android.text.TextUtils.TruncateAt.END);
        addSpaced(delivery, logSummary);
        addSpaced(delivery, button("Открыть журнал", this::showJournal));

        LinearLayout actions = row();
        actions.setPadding(dp(14), dp(8), dp(14), dp(10));
        screen.addView(actions);
        stopButton = button("Остановить", () -> {
            stop.set(true);
            record("После текущей группы очередь остановится.");
            updateUi();
        });
        actions.addView(stopButton);
        publish = button("Опубликовать", this::confirmPublication);
        publish.setTextColor(BACKGROUND);
        publish.setTypeface(null, Typeface.BOLD);
        publish.setBackground(new RippleDrawable(ColorStateList.valueOf(0x20000000), shape(GREEN), null));
        actions.addView(publish, new LinearLayout.LayoutParams(0, dp(50), 1));
    }

    private LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    private LinearLayout row() {
        LinearLayout layout = new LinearLayout(this);
        layout.setGravity(android.view.Gravity.CENTER_VERTICAL);
        return layout;
    }

    private GradientDrawable shape(int color) {
        GradientDrawable fill = new GradientDrawable();
        fill.setColor(color);
        fill.setCornerRadius(dp(13));
        return fill;
    }

    private TextView text(String value, int size, int color) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        return view;
    }

    private LinearLayout section(String title) {
        LinearLayout panel = column();
        panel.setBackground(shape(PANEL));
        panel.setPadding(dp(13), dp(12), dp(13), dp(13));
        TextView label = text(title, 18, TEXT);
        label.setTypeface(null, Typeface.BOLD);
        label.setPadding(0, 0, 0, dp(8));
        panel.addView(label);
        addSpaced(root, panel);
        return panel;
    }

    private void addSpaced(LinearLayout parent, View view) {
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(-1, -2);
        size.topMargin = dp(8);
        parent.addView(view, size);
    }

    private void buttons(LinearLayout parent, Button left, Button right) {
        LinearLayout pair = row();
        LinearLayout.LayoutParams first = new LinearLayout.LayoutParams(0, -2, 1);
        first.rightMargin = dp(7);
        pair.addView(left, first);
        pair.addView(right, new LinearLayout.LayoutParams(0, -2, 1));
        addSpaced(parent, pair);
    }

    private EditText field(LinearLayout parent, String hint, int type) {
        EditText edit = new EditText(this);
        edit.setHint(hint);
        edit.setInputType(type);
        edit.setTextColor(TEXT);
        edit.setHintTextColor(MUTED);
        edit.setTextSize(16);
        edit.setMinimumHeight(dp(46));
        edit.setPadding(dp(12), dp(10), dp(12), dp(10));
        GradientDrawable background = shape(FIELD);
        background.setStroke(dp(1), BORDER);
        edit.setBackground(background);
        addSpaced(parent, edit);
        return edit;
    }

    private Button button(String label, Runnable click) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextColor(new ColorStateList(
            new int[][]{new int[]{-android.R.attr.state_enabled}, new int[0]},
            new int[]{0xFF859494, TEXT}));
        button.setTextSize(14);
        button.setMinimumHeight(dp(46));
        button.setMinHeight(dp(46));
        button.setPadding(dp(10), dp(5), dp(10), dp(5));
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x25FFFFFF), shape(0xFF303D40), null));
        button.setOnClickListener(v -> click.run());
        return button;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private PyObject backend() {
        if (backend == null) {
            synchronized (MainActivity.class) {
                if (!Python.isStarted()) Python.start(new AndroidPlatform(getApplicationContext()));
            }
            backend = Python.getInstance().getModule("mobile").callAttr(
                "Mobile", getFilesDir().getAbsolutePath(), new LogSink(this), stop);
        }
        return backend;
    }

    @FunctionalInterface private interface Task {
        JSONObject run() throws Exception;
    }

    private void run(Task task, Consumer<JSONObject> done) {
        if (busy || closing) return;
        busy = true;
        updateUi();
        worker.execute(() -> {
            JSONObject result;
            try {
                result = task.run();
            } catch (Exception error) {
                result = new JSONObject(Collections.singletonMap("message", "Ошибка выполнения (" + error.getClass().getSimpleName() + ")."));
            }
            JSONObject response = result;
            runOnUiThread(() -> {
                if (closing) return;
                busy = false;
                done.accept(response);
                updateUi();
            });
        });
    }

    private JSONObject python(String method, Object... arguments) throws Exception {
        return new JSONObject(backend().callAttr(method, arguments).toJava(String.class));
    }

    private void updateUi() {
        credentials.setVisibility(connected ? View.GONE : View.VISIBLE);
        status.setTextColor(connected ? GREEN : MUTED);
        logout.setVisibility(connected ? View.VISIBLE : View.GONE);
        boolean enterCode = loginStep.equals("code");
        boolean enterPassword = loginStep.equals("password");
        code.setVisibility(enterCode ? View.VISIBLE : View.GONE);
        password.setVisibility(enterPassword ? View.VISIBLE : View.GONE);
        verify.setVisibility(enterCode || enterPassword ? View.VISIBLE : View.GONE);
        verify.setText(enterPassword ? "Войти с паролем" : "Проверить код");
        connect.setText(enterCode ? "Запросить код" : "Подключиться");
        for (View view : new View[]{apiId, apiHash, phone, code, password, connect, verify, description, interval}) {
            view.setEnabled(!busy);
        }
        logout.setEnabled(!busy);
        refresh.setEnabled(connected && !busy);
        folderButton.setEnabled(connected && !busy && !folders.isEmpty());
        groupsButton.setEnabled(connected && !busy && !groups.isEmpty());
        photoPicker.setEnabled(!busy && photos.size() < PHOTO_LIMIT);
        photoClear.setEnabled(!busy && !photos.isEmpty());
        photoClear.setVisibility(photos.isEmpty() ? View.GONE : View.VISIBLE);
        openPreset.setEnabled(!busy);
        savePreset.setEnabled(!busy);
        publish.setEnabled(connected && !busy && !selected.isEmpty());
        publish.setAlpha(publish.isEnabled() ? 1f : 0.45f);
        publish.setText(publishing ? "Публикация…" : "Опубликовать");
        stopButton.setEnabled(publishing && !stop.get());
        stopButton.setVisibility(publishing ? View.VISIBLE : View.GONE);
        photoCount.setText("Фото: " + photos.size() + " из " + PHOTO_LIMIT);
        groupCount.setText("Выбрано: " + selected.size() + " из " + groups.size());
        folderButton.setText(folderIndex == 0 ? "Все группы" : folders.get(folderIndex - 1).title);
    }

    private void connectManually() {
        String id = apiId.getText().toString().trim();
        String hash = apiHash.getText().toString().trim();
        String number = phone.getText().toString().replaceAll("[\\s()-]", "");
        if (!validCredentials(id, hash, number)) {
            status.setText("Проверь API ID, API hash и номер с кодом страны.");
            return;
        }
        preferences.edit().putString("api_id", id).putString("api_hash", hash).putString("phone", number).apply();
        connect(id, hash, number, true);
    }

    private static boolean validCredentials(String id, String hash, String number) {
        return id.matches("[1-9][0-9]{0,9}") && Long.parseLong(id) <= Integer.MAX_VALUE
            && hash.matches("[0-9a-fA-F]{32}") && number.matches("\\+[1-9][0-9]{6,14}");
    }

    private void connect(String id, String hash, String number, boolean requestCode) {
        loginStep = "";
        code.setText("");
        password.setText("");
        status.setText(requestCode ? "Подключаюсь…" : "Восстанавливаю сессию…");
        run(() -> python("connect", id, hash, number, requestCode), this::handleAuth);
    }

    private void submitSecret() {
        boolean isPassword = loginStep.equals("password");
        EditText input = isPassword ? password : code;
        String value = input.getText().toString();
        if (!isPassword) value = value.trim();
        if (value.isEmpty()) {
            status.setText(isPassword ? "Введи облачный пароль." : "Введи одноразовый код.");
            return;
        }
        String secret = value;
        String step = loginStep;
        input.setText("");
        status.setText(isPassword ? "Проверяю пароль…" : "Проверяю код…");
        run(() -> python("sign_in", step, secret), this::handleAuth);
    }

    private void handleAuth(JSONObject result) {
        loginStep = result.optString("step", loginStep);
        String message = result.optString("message", "");
        switch (loginStep) {
            case "ready" -> {
                connected = true;
                loginStep = "";
                status.setText("Подключён: " + result.optString("account"));
                loadGroups();
            }
            case "code", "password" -> {
                boolean isPassword = loginStep.equals("password");
                status.setText(!message.isEmpty() ? message
                    : isPassword ? "Код принят. Введи облачный пароль." : "Введи код из Telegram.");
                updateUi();
                (isPassword ? password : code).requestFocus();
            }
            default -> {
                loginStep = "";
                status.setText(message.isEmpty() ? "Аккаунт не подключён" : message);
            }
        }
    }

    private void loadGroups() {
        status.setText("Загружаю группы…");
        run(() -> python("groups"), result -> {
            JSONArray entries = result.optJSONArray("groups");
            if (entries == null) {
                status.setText(result.optString("message", "Не удалось загрузить группы."));
                return;
            }
            groups.clear();
            for (int i = 0; i < entries.length(); i++) {
                JSONArray item = entries.optJSONArray(i);
                if (item != null) groups.put(item.optString(0), item.optString(1));
            }
            selected.retainAll(groups.keySet());
            folders.clear();
            folderIndex = 0;
            JSONArray list = result.optJSONArray("folders");
            if (list != null) for (int i = 0; i < list.length(); i++) {
                JSONArray item = list.optJSONArray(i);
                if (item == null || item.optJSONArray(1) == null) continue;
                JSONArray ids = item.optJSONArray(1);
                Set<String> members = new LinkedHashSet<>();
                for (int j = 0; j < ids.length(); j++) members.add(ids.optString(j));
                folders.add(new Folder(item.optString(0), members));
            }
            status.setText("Группы загружены: " + groups.size());
            if (!result.isNull("message")) record("Папки: " + result.optString("message"));
        });
    }

    private void chooseFolder() {
        List<String> titles = new ArrayList<>();
        titles.add("Все группы");
        for (Folder folder : folders) titles.add(folder.title);
        new AlertDialog.Builder(this).setTitle("Папки Telegram")
            .setSingleChoiceItems(titles.toArray(new String[0]), folderIndex, (dialog, which) -> {
                folderIndex = which;
                dialog.dismiss();
                updateUi();
            }).setNegativeButton("Отмена", null).show();
    }

    private void chooseGroups() {
        Set<String> available = folderIndex == 0 ? groups.keySet() : folders.get(folderIndex - 1).ids;
        List<String> ids = new ArrayList<>();
        for (String id : groups.keySet()) if (available.contains(id)) ids.add(id);
        String[] names = new String[ids.size()];
        boolean[] checks = new boolean[ids.size()];
        for (int i = 0; i < ids.size(); i++) {
            names[i] = groups.get(ids.get(i));
            checks[i] = selected.contains(ids.get(i));
        }
        new AlertDialog.Builder(this).setTitle("Куда публиковать")
            .setMultiChoiceItems(names, checks, (dialog, which, checked) -> checks[which] = checked)
            .setPositiveButton("Готово", (dialog, which) -> {
                for (int i = 0; i < ids.size(); i++) {
                    if (checks[i]) selected.add(ids.get(i));
                    else selected.remove(ids.get(i));
                }
                updateUi();
            }).setNegativeButton("Отмена", null).show();
    }

    private void chooseTemplate() {
        run(() -> python("list_templates"), result -> {
            if (reportError(result)) return;
            JSONArray choices = result.optJSONArray("templates");
            if (choices == null || choices.length() == 0) {
                new AlertDialog.Builder(this).setTitle("Шаблоны")
                    .setMessage("Добавь описание или фото и нажми «Сохранить шаблон».")
                    .setPositiveButton("Понятно", null).show();
                return;
            }
            String[] names = new String[choices.length()];
            for (int i = 0; i < names.length; i++) names[i] = choices.optString(i);
            new AlertDialog.Builder(this).setTitle("Выбрать шаблон")
                .setItems(names, (dialog, which) -> askLoadTemplate(names[which]))
                .setNegativeButton("Отмена", null).show();
        });
    }

    private void askLoadTemplate(String name) {
        if (description.getText().toString().trim().isEmpty() && photos.isEmpty()) {
            loadTemplate(name);
            return;
        }
        new AlertDialog.Builder(this).setTitle("Загрузить шаблон?")
            .setMessage("Текущий текст и фото в редакторе будут заменены.")
            .setNegativeButton("Отмена", null)
            .setPositiveButton("Загрузить", (dialog, which) -> loadTemplate(name)).show();
    }

    private void loadTemplate(String name) {
        run(() -> python("load_template", name), result -> {
            if (reportError(result)) return;
            JSONArray paths = result.optJSONArray("photos");
            if (paths == null) return;
            clearPhotos();
            description.setText(result.optString("body"));
            for (int i = 0; i < paths.length(); i++) photos.add(new File(paths.optString(i)));
            renderPhotos();
            record("Загружен шаблон «" + name + "».");
            Toast.makeText(this, "Шаблон загружен", Toast.LENGTH_SHORT).show();
        });
    }

    private void nameTemplate() {
        String body = description.getText().toString();
        if (body.trim().isEmpty() && photos.isEmpty()) {
            Toast.makeText(this, "Добавь описание или фото.", Toast.LENGTH_SHORT).show();
            return;
        }
        JSONArray paths = new JSONArray();
        for (File photo : photos) paths.put(photo.getAbsolutePath());
        LinearLayout panel = column();
        panel.setPadding(dp(20), 0, dp(20), dp(8));
        EditText name = field(panel, "Название шаблона", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Сохранить шаблон")
            .setView(panel).setNegativeButton("Отмена", null).setPositiveButton("Сохранить", null).create();
        dialog.setOnShowListener(ignored -> {
            name.requestFocus();
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                String title = name.getText().toString().trim();
                if (title.isEmpty() || title.length() > 80) {
                    name.setError("Укажи от 1 до 80 символов");
                    return;
                }
                dialog.dismiss();
                saveTemplate(title, body, paths.toString(), false);
            });
        });
        dialog.getWindow().setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        dialog.show();
    }

    private void saveTemplate(String name, String body, String photoPaths, boolean overwrite) {
        run(() -> python("save_template", name, body, photoPaths, overwrite), result -> {
            if (reportError(result)) return;
            if (result.optBoolean("overwrite")) {
                new AlertDialog.Builder(this).setTitle("Заменить шаблон?")
                    .setMessage("Шаблон «" + name + "» уже существует.")
                    .setNegativeButton("Отмена", null)
                    .setPositiveButton("Заменить", (dialog, which) -> saveTemplate(name, body, photoPaths, true)).show();
                return;
            }
            record("Сохранён шаблон «" + name + "».");
            Toast.makeText(this, "Шаблон сохранён", Toast.LENGTH_SHORT).show();
        });
    }

    private void renderPhotos() {
        thumbnails.removeAllViews();
        photoStrip.setVisibility(photos.isEmpty() ? View.GONE : View.VISIBLE);
        int side = dp(66);
        for (File file : photos) {
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(file.getAbsolutePath(), options);
            options.inSampleSize = 1;
            while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > side * 2) {
                options.inSampleSize *= 2;
            }
            options.inJustDecodeBounds = false;
            ImageView thumbnail = new ImageView(this);
            thumbnail.setContentDescription("Фото " + (thumbnails.getChildCount() + 1));
            thumbnail.setScaleType(ImageView.ScaleType.CENTER_CROP);
            thumbnail.setBackground(shape(FIELD));
            thumbnail.setClipToOutline(true);
            thumbnail.setImageBitmap(BitmapFactory.decodeFile(file.getAbsolutePath(), options));
            LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(side, side);
            size.rightMargin = dp(6);
            thumbnails.addView(thumbnail, size);
        }
    }

    private void choosePhotos() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE).setType("image/*")
            .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/jpeg", "image/png"})
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(intent, PICK_PHOTOS);
        } catch (android.content.ActivityNotFoundException error) {
            record("На устройстве недоступно приложение для выбора фото.");
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK_PHOTOS || result != RESULT_OK || data == null) return;
        Set<Uri> picked = new LinkedHashSet<>();
        ClipData multi = data.getClipData();
        if (multi != null) {
            for (int i = 0; i < multi.getItemCount(); i++) picked.add(multi.getItemAt(i).getUri());
        } else if (data.getData() != null) {
            picked.add(data.getData());
        }
        if (photos.size() + picked.size() > PHOTO_LIMIT) {
            Toast.makeText(this, "Можно выбрать до 10 фотографий.", Toast.LENGTH_LONG).show();
            return;
        }
        List<File> copies = new ArrayList<>();
        run(() -> {
            try {
                for (Uri uri : picked) copies.add(copyPhoto(uri));
                return new JSONObject();
            } catch (IOException | SecurityException error) {
                for (File file : copies) file.delete();
                copies.clear();
                return new JSONObject(Collections.singletonMap("message", "Не удалось добавить фото. Выбери JPEG или PNG до 10 МБ."));
            }
        }, response -> {
            photos.addAll(copies);
            renderPhotos();
            reportError(response);
        });
    }

    private File copyPhoto(Uri uri) throws IOException {
        String mime = getContentResolver().getType(uri);
        String suffix = "image/png".equals(mime) ? ".png" : ".jpg";
        if (!"image/png".equals(mime) && !"image/jpeg".equals(mime)) throw new IOException("Unsupported photo type");
        if (!photoDirectory.isDirectory() && !photoDirectory.mkdirs()) {
            throw new IOException("Cannot create private photo directory");
        }
        File file = File.createTempFile("photo-", suffix, photoDirectory);
        try (InputStream input = getContentResolver().openInputStream(uri);
             FileOutputStream output = new FileOutputStream(file)) {
            if (input == null) throw new IOException("Cannot open photo");
            long total = 0;
            byte[] buffer = new byte[8192];
            for (int read; (read = input.read(buffer)) != -1;) {
                total += read;
                if (total > MAX_PHOTO_BYTES) throw new IOException("Photo too large");
                output.write(buffer, 0, read);
            }
            if (total == 0) throw new IOException("Empty photo");
        } catch (IOException | SecurityException error) {
            file.delete();
            throw error;
        }
        return file;
    }

    private void confirmPublication() {
        String body = description.getText().toString().trim();
        String pause = interval.getText().toString().trim();
        if (body.isEmpty() && photos.isEmpty()) {
            record("Добавь текст или фотографии.");
            return;
        }
        if (body.length() > (photos.isEmpty() ? 4096 : 1024)) {
            record("Слишком длинное описание. С фото доступно до 1024 символов, без фото — до 4096.");
            return;
        }
        if (!pause.matches("[0-9]{1,5}") || Integer.parseInt(pause) < 1 || Integer.parseInt(pause) > 86400) {
            record("Укажи паузу от 1 до 86 400 секунд.");
            return;
        }
        int delay = Integer.parseInt(pause);
        JSONArray targetIds = new JSONArray();
        List<String> titles = new ArrayList<>();
        for (Map.Entry<String, String> group : groups.entrySet()) if (selected.contains(group.getKey())) {
            targetIds.put(group.getKey());
            titles.add(group.getValue());
        }
        if (titles.isEmpty()) return;
        new AlertDialog.Builder(this).setTitle("Опубликовать от твоего имени?")
            .setMessage(android.text.TextUtils.join("\n", titles) + "\n\nПауза: " + delay + " сек.")
            .setNegativeButton("Отмена", null)
            .setPositiveButton("Опубликовать", (dialog, which) -> publish(targetIds, body, delay)).show();
    }

    private void publish(JSONArray targets, String body, int delay) {
        JSONArray paths = new JSONArray();
        for (File photo : photos) paths.put(photo.getAbsolutePath());
        stop.set(false);
        publishing = true;
        record("Начинаю публикацию.");
        run(() -> python("publish", targets.toString(), body, paths.toString(), delay), result -> {
            publishing = false;
            reportError(result);
        });
    }

    private void askLogout() {
        new AlertDialog.Builder(this).setTitle("Выйти из сессии")
            .setMessage("Для следующего входа понадобится код Telegram.")
            .setNegativeButton("Отмена", null)
            .setPositiveButton("Выйти", (dialog, which) -> run(() -> python("log_out"), result -> {
                if (reportError(result)) return;
                connected = false;
                groups.clear();
                selected.clear();
                folders.clear();
                folderIndex = 0;
                status.setText("Сеанс Telegram завершён.");
            })).show();
    }

    private boolean reportError(JSONObject result) {
        String error = result.optString("message", "");
        if (error.isEmpty()) return false;
        record(error);
        return true;
    }

    private void record(String message) {
        journal.append(message).append('\n');
        if (journal.length() > 12000) journal.delete(0, journal.length() - 12000);
        logSummary.setText(message);
    }

    private void showJournal() {
        new AlertDialog.Builder(this).setTitle("Журнал")
            .setMessage(journal.length() == 0 ? "Записей пока нет." : journal.toString())
            .setPositiveButton("Закрыть", null).show();
    }

    private void help() {
        new AlertDialog.Builder(this).setTitle("Как начать")
            .setMessage("На my.telegram.org открой API development tools и получи API ID и API hash. "
                + "Введи их и свой номер, затем код из Telegram и облачный пароль, если запросит приложение.\n\n"
                + "Добавь описание и фото, выбери группы и проверь список перед отправкой. "
                + "Соблюдай правила Telegram и групп. TG Publisher — стороннее приложение, используй его на свой риск.")
            .setPositiveButton("Понятно", null).show();
    }

    private void clearPhotos() {
        for (File photo : photos) {
            if (photoDirectory.equals(photo.getParentFile())) photo.delete();
        }
        photos.clear();
    }

    @Override protected void onStop() {
        if (publishing) {
            stop.set(true);
            updateUi();
        }
        preferences.edit().putString("draft", description.getText().toString())
            .putString("interval", interval.getText().toString()).apply();
        super.onStop();
    }

    @Override protected void onDestroy() {
        closing = true;
        stop.set(true);
        worker.execute(() -> {
            try {
                if (backend != null) backend.callAttr("close");
            } finally {
                File[] remaining = photoDirectory.listFiles();
                if (remaining != null) {
                    for (File photo : remaining) photo.delete();
                }
                photoDirectory.delete();
            }
        });
        worker.shutdown();
        super.onDestroy();
    }
}
