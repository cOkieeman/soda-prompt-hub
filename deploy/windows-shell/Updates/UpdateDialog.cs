namespace SodaPromptHub.Updates;

// Modeless, independent of the launcher's visibility. Closing it while downloading
// only hides the window; cancellation is a separate explicit action.
internal sealed class UpdateDialog : Form
{
    private readonly Label headline = new();
    private readonly Label version = new();
    private readonly Label notes = new();
    private readonly Label hint = new();
    private readonly Panel details = new();
    private readonly Panel progress = new();
    private readonly Panel completed = new();
    private readonly Button secondary = new();
    private readonly Button primary = new();
    private bool silent;
    private bool locked;
    private readonly List<Font> fonts = new();
    protected override bool ShowWithoutActivation => silent;
    internal event Action? Confirmed;
    internal event Action? Secondary;
    internal event Action? Dismissed;

    internal UpdateDialog(bool worker, Icon icon)
    {
        SuspendLayout();
        Text = (worker ? "Soda Compute Worker" : "Soda Prompt Hub") + " · 程序更新";
        Icon = icon;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MinimizeBox = true;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(498, 348);
        BackColor = worker ? Color.FromArgb(29, 30, 27) : Color.FromArgb(244, 241, 233);
        ForeColor = worker ? Color.FromArgb(244, 237, 223) : Color.FromArgb(28, 29, 25);
        var accent = worker ? Color.FromArgb(215, 228, 85) : Color.FromArgb(166, 55, 28);
        var muted = worker ? Color.FromArgb(204, 201, 184) : Color.FromArgb(86, 86, 77);
        var border = worker ? Color.FromArgb(92, 93, 83) : Color.FromArgb(180, 177, 165);

        Font Face(float size, bool bold = false)
        {
            var font = new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular);
            fonts.Add(font);
            return font;
        }
        void Place(Control control, int x, int y, int w, int h)
        {
            control.SetBounds(x, y, w, h);
            if (control is Label label)
            {
                label.UseMnemonic = false;
                label.TextAlign = ContentAlignment.MiddleLeft;
            }
            Controls.Add(control);
        }

        Font = Face(10);
        Place(new Panel { BackColor = accent }, 0, 0, 498, 4);
        Place(headline, 24, 18, 450, 38);
        headline.Font = Face(17, true);
        Place(version, 25, 58, 450, 24);
        version.ForeColor = muted;
        Place(details, 26, 97, 446, 112);
        details.BackColor = worker ? Color.FromArgb(43, 44, 39) : Color.FromArgb(232, 229, 217);
        details.AutoScroll = true;
        details.Padding = new Padding(14, 12, 14, 12);
        notes.AutoSize = true;
        notes.UseMnemonic = false;
        notes.Location = new Point(14, 12);
        notes.MaximumSize = new Size(394, 0);
        details.Controls.Add(notes);

        Place(progress, 26, 219, 446, 8);
        progress.BackColor = border;
        completed.BackColor = accent;
        completed.Dock = DockStyle.Left;
        progress.Controls.Add(completed);
        Place(hint, 25, 232, 448, 45);
        hint.Font = Face(9);
        hint.ForeColor = muted;
        Place(secondary, 174, 288, 130, 38);
        Place(primary, 316, 288, 156, 38);
        foreach (var button in new[] { secondary, primary })
        {
            button.FlatStyle = FlatStyle.Flat;
            button.FlatAppearance.BorderColor = border;
            button.Cursor = Cursors.Hand;
            button.UseMnemonic = false;
        }
        primary.Font = Face(10, true);
        primary.BackColor = accent;
        primary.ForeColor = worker ? Color.FromArgb(23, 24, 21) : Color.White;
        primary.FlatAppearance.BorderSize = 0;
        secondary.Click += (_, _) => Secondary?.Invoke();
        primary.Click += (_, _) => Confirmed?.Invoke();
        FormClosing += (_, e) =>
        {
            if (e.CloseReason != CloseReason.UserClosing) return;
            e.Cancel = true;
            if (!locked) Dismissed?.Invoke();
        };
        ResumeLayout(true);
    }

    protected override bool ProcessCmdKey(ref Message message, Keys key)
    {
        if (key != Keys.Escape) return base.ProcessCmdKey(ref message, key);
        if (!locked) Dismissed?.Invoke();
        return true;
    }

    internal void Present(bool automatic)
    {
        silent = automatic;
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        if (!Visible) Show();
        if (!automatic) Activate();
    }

    internal void Render(string title, string description, string content, string message,
        string action, string alternate, bool downloading = false, bool installing = false)
    {
        locked = installing;
        headline.Text = title;
        version.Text = description;
        notes.Text = content;
        details.AutoScrollPosition = Point.Empty;
        hint.Text = message;
        progress.Visible = downloading;
        if (downloading) completed.Width = 0;
        secondary.Text = alternate;
        secondary.Visible = alternate.Length != 0;
        primary.Text = action;
        primary.Enabled = !installing;
        // Avoid handing Enter to Install after a download finishes.
        ActiveControl = secondary.Visible ? secondary : null;
    }

    internal void Report(int percent, string message)
    {
        completed.Width = progress.ClientSize.Width * Math.Clamp(percent, 0, 100) / 100;
        hint.Text = message;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) foreach (var font in fonts) font.Dispose();
        base.Dispose(disposing);
    }
}
