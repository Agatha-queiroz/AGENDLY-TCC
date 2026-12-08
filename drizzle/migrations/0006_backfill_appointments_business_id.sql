UPDATE public.appointments a SET business_id = b.id
FROM public.businesses b
WHERE a.business_id IS NULL AND b.user_id = a.user_id;