use piratetok_live_rs::structs::proto::user::UserIdentity;
use piratetok_live_rs::structs::TikTokLiveEvent;
use piratetok_live_rs::TikTokLive;
use std::collections::BTreeMap;
use std::time::Duration;

fn user_name(user: Option<&UserIdentity>) -> &str {
    user.map(|u| u.nickname.as_str()).unwrap_or("?")
}

fn user_handle(user: Option<&UserIdentity>) -> &str {
    user.map(|u| u.unique_id.as_str()).unwrap_or("?")
}

fn avatar(user: Option<&UserIdentity>) -> &str {
    user
        .and_then(|u| u.avatar_thumb.as_ref())
        .and_then(|img| img.url_list.first())
        .map(|url| url.as_str())
        .unwrap_or("")
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let username = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "tv_asahi_news".to_string())
        .trim_start_matches('@')
        .to_string();

    println!("[rust] connecting to @{username}");
    let mut stream = TikTokLive::builder(&username).connect().await?;

    let mut counts: BTreeMap<&'static str, u32> = BTreeMap::new();
    let run_secs = std::env::var("RUN_SECS").ok().and_then(|v| v.parse().ok()).unwrap_or(30u64);
    let deadline = tokio::time::sleep(Duration::from_secs(run_secs));
    tokio::pin!(deadline);

    loop {
        tokio::select! {
            _ = &mut deadline => {
                println!("[rust] time limit reached");
                break;
            }
            event = stream.next_event() => {
                let event = match event {
                    Ok(event) => event,
                    Err(error) => {
                        eprintln!("[rust] stream error: {error}");
                        break;
                    }
                };

                match event {
                    TikTokLiveEvent::Connected { room_id } => {
                        println!("[connected] room={room_id}");
                    }
                    TikTokLiveEvent::Reconnecting { attempt, max_retries, delay_secs } => {
                        println!("[reconnecting] attempt={attempt}/{max_retries} delay={delay_secs}s");
                    }
                    TikTokLiveEvent::Disconnected => {
                        println!("[disconnected]");
                        break;
                    }
                    TikTokLiveEvent::Chat(msg) => {
                        *counts.entry("chat").or_default() += 1;
                        if counts["chat"] <= 8 {
                            println!(
                                "[chat] @{} ({}) msg_id={} create_time={} :: {}",
                                user_handle(msg.user.as_ref()),
                                user_name(msg.user.as_ref()),
                                msg.common.as_ref().map(|c| c.msg_id).unwrap_or(0),
                                msg.common.as_ref().map(|c| c.create_time).unwrap_or(0),
                                msg.comment
                            );
                        }
                    }
                    TikTokLiveEvent::Gift(msg) => {
                        *counts.entry("gift").or_default() += 1;
                        let gift = msg.gift_details.as_ref().map(|g| g.gift_name.as_str()).unwrap_or("?");
                        println!(
                            "[gift] @{} {} x{} diamonds={} streak_over={}",
                            user_handle(msg.user.as_ref()),
                            gift,
                            msg.repeat_count,
                            msg.diamond_total(),
                            msg.is_streak_over()
                        );
                    }
                    TikTokLiveEvent::Like(msg) => {
                        *counts.entry("like").or_default() += 1;
                        if counts["like"] <= 5 {
                            println!(
                                "[like] @{} +{} total={}",
                                user_handle(msg.user.as_ref()),
                                msg.like_count,
                                msg.total_like_count
                            );
                        }
                    }
                    TikTokLiveEvent::Join(msg) | TikTokLiveEvent::Member(msg) => {
                        *counts.entry("join").or_default() += 1;
                        if counts["join"] <= 8 {
                            println!(
                                "[join] @{} ({}) avatar={}",
                                user_handle(msg.user.as_ref()),
                                user_name(msg.user.as_ref()),
                                avatar(msg.user.as_ref())
                            );
                        }
                    }
                    TikTokLiveEvent::Follow(msg) => {
                        *counts.entry("follow").or_default() += 1;
                        println!("[follow] @{}", user_handle(msg.user.as_ref()));
                    }
                    TikTokLiveEvent::Share(msg) => {
                        *counts.entry("share").or_default() += 1;
                        println!("[share] @{}", user_handle(msg.user.as_ref()));
                    }
                    TikTokLiveEvent::RoomUserSeq(msg) => {
                        *counts.entry("viewers").or_default() += 1;
                        if counts["viewers"] <= 5 {
                            println!("[viewers] total={} anonymous={}", msg.total_user, msg.anonymous);
                        }
                    }
                    TikTokLiveEvent::LiveEnded(_) => {
                        println!("[live ended]");
                        break;
                    }
                    _ => {
                        *counts.entry("other").or_default() += 1;
                    }
                }
            }
        }
    }

    println!("[rust] counts {counts:?}");
    Ok(())
}

