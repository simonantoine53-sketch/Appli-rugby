-- Remise à zéro des discussions du club RC Test (base de test uniquement), avant tests/chat.js
update clubs set settings = coalesce(settings, '{}'::jsonb) - 'chat' where id = '20000000-0000-4000-8000-000000000001';
delete from conversation_reports where club_id = '20000000-0000-4000-8000-000000000001';
delete from conversations where club_id = '20000000-0000-4000-8000-000000000001';
delete from user_blocks where blocker_id::text like '10000000-0000-4000-8000-%';
update profile_private set chat_adult_at = null where user_id::text like '10000000-0000-4000-8000-%';
