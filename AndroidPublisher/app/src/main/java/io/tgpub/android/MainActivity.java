package io.tgpub.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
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
    private static final int GREEN = Color.rgb(35, 124, 57);
    private static final int MUTED = Color.rgb(181, 185, 189);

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
    private TextView status, groupCount, photoCount, journal;
    private EditText apiId, apiHash, phone, code, password, description, interval;
    private Button connect, verify, logout, refresh, folderButton, groupsButton;
    private Button photoPicker, photoClear, publish, stopButton;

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
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(16), dp(14), dp(16), dp(24));
        root.setBackgroundColor(Color.rgb(32, 34, 36));
        scroll.addView(root);
        setContentView(scroll);

        heading("TG Publisher");
        status = label("Аккаунт не подключён", 15, MUTED);
        root.addView(button("Как начать", this::help));

        credentials = new LinearLayout(this);
        credentials.setOrientation(LinearLayout.VERTICAL);
        root.addView(credentials);
        apiId = field(credentials, "API ID", InputType.TYPE_CLASS_NUMBER);
        apiHash = field(credentials, "API hash", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        phone = field(credentials, "Телефон с кодом страны", InputType.TYPE_CLASS_PHONE);
        apiId.setText(preferences.getString("api_id", ""));
        apiHash.setText(preferences.getString("api_hash", ""));
        phone.setText(preferences.getString("phone", ""));
        connect = button("Подключиться", this::connectManually);
        credentials.addView(connect);
        code = field(credentials, "Одноразовый код Telegram", InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        password = field(credentials, "Облачный пароль Telegram", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        verify = button("Продолжить", this::submitSecret);
        credentials.addView(verify);
        logout = button("Выйти из сессии", this::askLogout);
        root.addView(logout);

        heading("Объявление");
        description = field(root, "Описание объявления", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        description.setMinLines(4);
        description.setGravity(android.view.Gravity.TOP);
        description.setText(preferences.getString("draft", ""));
        photoCount = label("Фото: 0 из 10", 14, MUTED);
        photoPicker = button("Добавить фото", this::choosePhotos);
        photoClear = button("Убрать фото", () -> {
            clearPhotos();
            updateUi();
        });
        root.addView(photoPicker);
        root.addView(photoClear);

        heading("Группы");
        groupCount = label("Выбрано: 0", 14, MUTED);
        folderButton = button("Все группы", this::chooseFolder);
        groupsButton = button("Выбрать группы", this::chooseGroups);
        refresh = button("Обновить группы", this::loadGroups);
        root.addView(folderButton);
        root.addView(groupsButton);
        root.addView(refresh);

        heading("Публикация");
        interval = field(root, "Пауза между группами, сек.", InputType.TYPE_CLASS_NUMBER);
        interval.setText(preferences.getString("interval", "60"));
        publish = button("Опубликовать", this::confirmPublication);
        publish.setBackgroundTintList(android.content.res.ColorStateList.valueOf(GREEN));
        root.addView(publish);
        stopButton = button("Остановить", () -> {
            stop.set(true);
            record("После текущей группы очередь остановится.");
            updateUi();
        });
        root.addView(stopButton);
        heading("Журнал");
        journal = label("", 14, Color.WHITE);
        journal.setTextIsSelectable(true);
    }

    private TextView label(String text, int size, int color) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(size);
        view.setTextColor(color);
        view.setPadding(0, dp(3), 0, dp(4));
        root.addView(view);
        return view;
    }

    private void heading(String text) {
        TextView title = label(text, 22, Color.WHITE);
        title.setTypeface(null, Typeface.BOLD);
        title.setPadding(0, dp(16), 0, dp(5));
    }

    private EditText field(LinearLayout parent, String hint, int type) {
        EditText edit = new EditText(this);
        edit.setHint(hint);
        edit.setInputType(type);
        edit.setTextSize(16);
        parent.addView(edit, new LinearLayout.LayoutParams(-1, -2));
        return edit;
    }

    private Button button(String text, Runnable click) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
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
        publish.setEnabled(connected && !busy && !selected.isEmpty());
        stopButton.setEnabled(publishing && !stop.get());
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
        String text = journal.getText() + message + "\n";
        journal.setText(text.length() > 12000 ? text.substring(text.length() - 12000) : text);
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
        for (File photo : photos) photo.delete();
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
