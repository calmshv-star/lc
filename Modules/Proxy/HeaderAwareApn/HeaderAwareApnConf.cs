namespace HeaderAwareApn;

public sealed class HeaderAwareApnConf
{
    public bool enable { get; set; }

    public string host { get; set; }

    public string secret { get; set; }

    public int ttl { get; set; } = 21_600;
}
